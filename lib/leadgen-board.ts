import 'server-only';
import { and, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';
import { db } from './db';
import { leads, opportunities, opportunityStageHistory } from './schema';
import { LeadgenError, readableLead } from './leadgen';
import { writeLeadgenAudit } from './leadgen-audit';
import { canMoveToBoard, qualificationGaps, BANT_KEYS, BANT_LABELS } from './leadgen-rules';
import { resolveCompany } from './prospects';
import { newShareToken } from './queries';
import type { leadQualificationSchema } from './validations';
import type { Viewer } from './session';

/**
 * M74: qualification fields on a lead, and the move to the pipeline board.
 *
 * A lead is "ready" when qualificationGaps() is empty. The move creates the
 * opportunity with everything the lead holds, in one transaction with the
 * lead's status change and the audit row. Nobody is assigned to it: Admin
 * picks the TA on the board (PUT /api/opportunities/[id]/owners), and leadgen
 * has no part in that.
 */

type QualificationInput = z.output<typeof leadQualificationSchema>;

const now = () => new Date().toISOString();

export async function saveQualification(v: Viewer, leadId: number, data: QualificationInput) {
  const { lead, access } = await readableLead(v, leadId);
  if (!access.edit) throw new LeadgenError('You cannot edit this lead', 403);
  if (lead.deactivatedAt) throw new LeadgenError('This lead is deactivated', 409);
  if (lead.status === 'requirement_raised' || lead.status === 'closed_lost') {
    throw new LeadgenError('This lead is already closed or on the board', 409);
  }
  const row = await db.update(leads).set({ ...data, updatedAt: now() }).where(eq(leads.id, leadId)).returning().get();
  return { lead: row, gaps: qualificationGaps(row) };
}

export async function moveLeadToBoard(v: Viewer, leadId: number) {
  const { lead, access } = await readableLead(v, leadId);
  if (v.role !== 'admin' && v.role !== 'leadgen') throw new LeadgenError('Only Leadgen or Admin can move a lead to the board', 403);
  if (!access.edit) throw new LeadgenError('You cannot move this lead', 403);
  if (lead.deactivatedAt) throw new LeadgenError('This lead is deactivated', 409);
  if (!canMoveToBoard(lead.status)) {
    throw new LeadgenError(
      lead.status === 'requirement_raised' ? 'Already on the pipeline board' : 'A closed lead cannot be moved',
      409,
    );
  }
  const gaps = qualificationGaps(lead);
  if (gaps.length) throw new LeadgenError(`Still missing: ${gaps.join(', ')}`, 422, { gaps });

  const bant = BANT_KEYS.filter((k) => lead[`bant${k[0].toUpperCase()}${k.slice(1)}` as 'bantBudget']).map((k) => BANT_LABELS[k]);
  const note = [
    `Moved from lead #${lead.id}`,
    lead.summary?.trim(),
    bant.length ? `Qualified on: ${bant.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join('. ');

  return db.transaction(async (tx) => {
    const company = await resolveCompany(
      tx,
      { clientId: lead.clientId ?? undefined, prospectId: lead.prospectId ?? undefined, companyName: lead.companyName },
      { uid: v.uid || null, role: v.role },
    );
    const opp = await tx
      .insert(opportunities)
      .values({
        clientId: company.clientId,
        prospectId: company.prospectId,
        companyName: company.companyName,
        leadId: lead.id,
        leadOwnerUserId: lead.leadOwnerUserId,
        salesOwnerUserId: lead.salesOwnerUserId,
        title: lead.title,
        experienceMin: lead.experienceMin,
        experienceMax: lead.experienceMax,
        workMode: lead.workMode,
        location: lead.location,
        requiredCount: lead.requiredCount!,
        currency: lead.currency ?? 'INR',
        budgetMin: lead.budgetMin,
        budgetMax: lead.budgetMax,
        jdContent: lead.jdContent,
        workingDays: lead.workingDays,
        workingHours: lead.workingHours,
        durationMonths: lead.durationMonths,
        stage: 'requirement',
        priority: 'medium',
        shareToken: newShareToken(),
      })
      .returning()
      .get();

    await tx
      .insert(opportunityStageHistory)
      .values({ opportunityId: opp.id, fromStage: null, toStage: 'requirement', note, userId: v.uid || null })
      .run();

    // Unlike markRequirementRaised(), which only moves a lead Sales holds, this
    // also moves an open lead: Sales is optional on this path.
    await tx
      .update(leads)
      .set({ status: 'requirement_raised', updatedAt: now() })
      .where(and(eq(leads.id, lead.id), inArray(leads.status, ['open', 'handed_off'])))
      .run();

    await writeLeadgenAudit(tx, {
      actorUserId: v.uid,
      action: 'move_to_board',
      entity: 'lead',
      entityId: lead.id,
      label: `${lead.title} · ${lead.companyName}`,
      detail: { opportunityId: opp.id },
    });
    return opp;
  });
}
