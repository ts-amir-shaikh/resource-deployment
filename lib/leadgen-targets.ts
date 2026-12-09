import 'server-only';
import { and, asc, desc, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { z } from 'zod';
import { db } from './db';
import {
  activities,
  campaignImports,
  campaignTargets,
  campaigns,
  leads,
  opportunities,
  prospectContacts,
  prospects,
  users,
} from './schema';
import { canSetOwner } from './ownership';
import { campaignAccessFor, prospectAccessFor, targetAccessFor, targetScope } from './leadgen-ownership';
import { LeadgenError, companyDuplicates } from './leadgen';
import { writeLeadgenAudit } from './leadgen-audit';
import {
  INTRO_KIND_LABELS,
  isPositiveOutcome,
  promoteError,
  stageAfterMeeting,
  targetStatusAfterTouch,
  targetStatusError,
  type TargetStatus,
} from './leadgen-rules';
import type { targetPromoteSchema, targetStatusSchema, targetTouchSchema } from './validations';
import type { ImportPlan } from './leadgen-import';
import type { Viewer } from './session';

/**
 * M72: cold targets and their outreach. A target is a person imported into a
 * campaign; every touch is an `activities` row carrying `target_id`, so the
 * history survives promotion (the row is re-pointed at the prospect and keeps
 * its target id). Every function checks access before it reads or writes, the
 * same convention as lib/leadgen.ts, and an unreadable row is "not found".
 */

type TouchInput = z.output<typeof targetTouchSchema>;
type StatusInput = z.output<typeof targetStatusSchema>;
type PromoteInput = z.output<typeof targetPromoteSchema>;

const now = () => new Date().toISOString();
const owner = alias(users, 'target_owner');

export type TargetFilters = {
  status?: string;
  q?: string;
  ownerUserId?: number;
  /** Deactivated rows (and those of a deactivated campaign) are hidden unless asked for. */
  includeDeactivated?: boolean;
};

export async function listTargets(v: Viewer, campaignId: number, f: TargetFilters = {}) {
  const scope = await targetScope(v);
  const q = f.q?.trim();
  const where = and(
    eq(campaignTargets.campaignId, campaignId),
    scope,
    f.status ? eq(campaignTargets.status, f.status as TargetStatus) : undefined,
    f.ownerUserId ? eq(campaignTargets.ownerUserId, f.ownerUserId) : undefined,
    f.includeDeactivated
      ? undefined
      : and(
          isNull(campaignTargets.deactivatedAt),
          sql`not exists (select 1 from campaigns c where c.id = ${campaignTargets.campaignId} and c.deactivated_at is not null)`,
        ),
    q
      ? or(
          like(campaignTargets.companyName, `%${q}%`),
          like(campaignTargets.contactName, `%${q}%`),
          like(campaignTargets.email, `%${q}%`),
        )
      : undefined,
  );
  const rows = await db
    .select({
      id: campaignTargets.id,
      campaignId: campaignTargets.campaignId,
      companyName: campaignTargets.companyName,
      contactName: campaignTargets.contactName,
      designation: campaignTargets.designation,
      email: campaignTargets.email,
      mobile: campaignTargets.mobile,
      linkedin: campaignTargets.linkedin,
      location: campaignTargets.location,
      insight: campaignTargets.insight,
      remarks: campaignTargets.remarks,
      ownerUserId: campaignTargets.ownerUserId,
      ownerName: owner.name,
      status: campaignTargets.status,
      touchCount: campaignTargets.touchCount,
      lastTouchAt: campaignTargets.lastTouchAt,
      nextTouchDate: campaignTargets.nextTouchDate,
      parkedReason: campaignTargets.parkedReason,
      promotedProspectId: campaignTargets.promotedProspectId,
      deactivatedAt: campaignTargets.deactivatedAt,
    })
    .from(campaignTargets)
    .leftJoin(owner, eq(campaignTargets.ownerUserId, owner.id))
    .where(where)
    .orderBy(asc(campaignTargets.companyName), asc(campaignTargets.contactName), asc(campaignTargets.id))
    .all();

  // Which of them have a positive response on file: that is what enables Promote.
  const ids = rows.map((r) => r.id);
  const positive = new Set<number>();
  if (ids.length) {
    const acts = await db
      .select({ targetId: activities.targetId, outcome: activities.outcome })
      .from(activities)
      .where(inArray(activities.targetId, ids))
      .all();
    for (const a of acts) if (a.targetId !== null && isPositiveOutcome(a.outcome)) positive.add(a.targetId);
  }
  return rows.map((r) => ({ ...r, hasPositive: positive.has(r.id) }));
}

export type TargetRow = Awaited<ReturnType<typeof listTargets>>[number];

/** The target with its owner, or "not found" when the viewer may not read it. */
async function loadTarget(v: Viewer, id: number) {
  const t = await db.select().from(campaignTargets).where(eq(campaignTargets.id, id)).get();
  if (!t) throw new LeadgenError('Target not found', 404);
  const access = await targetAccessFor(v, t.ownerUserId);
  if (!access.read) throw new LeadgenError('Target not found', 404);
  return { target: t, access };
}

/** A live campaign: a deactivated one stops accepting work on its targets. */
async function liveCampaign(campaignId: number) {
  const c = await db
    .select({ id: campaigns.id, deactivatedAt: campaigns.deactivatedAt })
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .get();
  if (!c) throw new LeadgenError('Campaign not found', 404);
  if (c.deactivatedAt) throw new LeadgenError('This campaign is deactivated', 409);
}

async function editableTarget(v: Viewer, id: number) {
  const { target, access } = await loadTarget(v, id);
  if (!access.edit) throw new LeadgenError('You cannot edit this target', 403);
  if (target.deactivatedAt) throw new LeadgenError('This target is deactivated', 409);
  await liveCampaign(target.campaignId);
  return target;
}

/**
 * Log one outreach touch. Counters and status move in the same transaction as
 * the activity, so a touch is never counted without being recorded.
 */
export async function logTouch(v: Viewer, targetId: number, data: TouchInput) {
  const t = await editableTarget(v, targetId);
  if (t.status === 'promoted') {
    throw new LeadgenError('Already promoted; log activity on the prospect instead', 409);
  }
  return db.transaction(async (tx) => {
    const act = await tx
      .insert(activities)
      .values({
        targetId,
        campaignId: t.campaignId,
        type: data.type,
        activityDate: data.activityDate,
        outcome: data.outcome,
        notes: data.notes,
        nextFollowUp: data.nextTouchDate ?? null,
        byUserId: v.uid || null,
      })
      .returning()
      .get();
    const target = await tx
      .update(campaignTargets)
      .set({
        touchCount: sql`${campaignTargets.touchCount} + 1`,
        lastTouchAt: data.activityDate,
        // `?? null`: an undefined field is skipped by .set(), which would leave a stale date behind.
        nextTouchDate: data.nextTouchDate ?? null,
        status: targetStatusAfterTouch(t.status),
        parkedReason: null,
        updatedAt: now(),
      })
      .where(eq(campaignTargets.id, targetId))
      .returning()
      .get();
    return { activity: act, target };
  });
}

/** Park or reopen a target. */
export async function setTargetStatus(v: Viewer, targetId: number, data: StatusInput) {
  const t = await editableTarget(v, targetId);
  const problem = targetStatusError(t.status, data.status, data.parkedReason);
  if (problem) throw new LeadgenError(problem);
  return db
    .update(campaignTargets)
    .set({
      status: data.status,
      parkedReason: data.status === 'parked' ? data.parkedReason!.trim() : null,
      updatedAt: now(),
    })
    .where(eq(campaignTargets.id, targetId))
    .returning()
    .get();
}

/**
 * M73: turn a target that answered positively into a prospect.
 *
 * One transaction. The company is matched against prospects and clients first
 * and the user chooses: join the prospect that already exists, or create a new
 * one anyway. The person becomes a contact (reusing an existing contact of the
 * same email or name), their touches are re-filed under the prospect and keep
 * their target id, and the introduction that was arranged is logged with a
 * follow-up on its date so it lands in the owner's follow-ups panel.
 */
export async function promoteTarget(v: Viewer, targetId: number, data: PromoteInput) {
  const t = await editableTarget(v, targetId);
  const touches = await db
    .select({ outcome: activities.outcome })
    .from(activities)
    .where(eq(activities.targetId, targetId))
    .all();
  const problem = promoteError(t, touches);
  if (problem) throw new LeadgenError(problem, 409);

  let attach: typeof prospects.$inferSelect | undefined;
  if (data.attachProspectId !== null) {
    attach = await db.select().from(prospects).where(eq(prospects.id, data.attachProspectId)).get();
    if (!attach) throw new LeadgenError('That prospect no longer exists', 404);
    if (attach.deactivatedAt) throw new LeadgenError('That prospect is deactivated', 409);
    const access = await prospectAccessFor(v, attach.ownerUserId);
    if (!access.edit) {
      throw new LeadgenError('You cannot add to that prospect; ask its owner or the Leadgen head', 403);
    }
  } else if (!data.confirmNew) {
    const hits = await companyDuplicates(t.companyName);
    if (hits.length) {
      throw new LeadgenError('A company with a similar name already exists', 409, { duplicates: hits });
    }
  }

  const today = now().slice(0, 10);
  return db.transaction(async (tx) => {
    let prospectId: number;
    if (attach) {
      prospectId = attach.id;
      const next = stageAfterMeeting(attach.stage);
      await tx
        .update(prospects)
        .set({
          ...(next ? { stage: next } : {}),
          campaignId: attach.campaignId ?? t.campaignId,
          updatedAt: now(),
        })
        .where(eq(prospects.id, prospectId))
        .run();
    } else {
      const row = await tx
        .insert(prospects)
        .values({
          companyName: t.companyName,
          stage: 'meeting_set',
          temperature: 'warm',
          source: 'campaign',
          campaignId: t.campaignId,
          ownerUserId: t.ownerUserId ?? (v.role === 'leadgen' ? v.uid || null : null),
          location: t.location,
          notes: t.insight,
          createdByUserId: v.uid || null,
          updatedAt: now(),
        })
        .returning()
        .get();
      prospectId = row.id;
    }

    // The person becomes a contact, unless the prospect already has them.
    const existing = await tx.select().from(prospectContacts).where(eq(prospectContacts.prospectId, prospectId)).all();
    const same = existing.find((c) =>
      t.email && c.email ? c.email.toLowerCase() === t.email.toLowerCase() : c.name.trim().toLowerCase() === t.contactName.trim().toLowerCase(),
    );
    const contactId =
      same?.id ??
      (
        await tx
          .insert(prospectContacts)
          .values({
            prospectId,
            name: t.contactName,
            designation: t.designation,
            email: t.email,
            mobile: t.mobile,
            linkedin: t.linkedin,
            notes: t.remarks,
            isPrimary: existing.length === 0,
          })
          .returning()
          .get()
      ).id;

    // Re-file the outreach under the prospect; target_id stays, so the funnel still counts it.
    await tx.update(activities).set({ prospectId, contactId }).where(eq(activities.targetId, targetId)).run();

    const label = INTRO_KIND_LABELS[data.introKind];
    await tx
      .insert(activities)
      .values({
        prospectId,
        campaignId: t.campaignId,
        contactId,
        targetId,
        type: data.introKind === 'phone_call' ? 'call' : 'meeting',
        activityDate: today,
        outcome: 'meeting_booked',
        notes: [`Introduction arranged: ${label}`, data.notes].filter(Boolean).join('. '),
        nextFollowUp: data.introDate >= today ? data.introDate : null,
        nextStep: `${label} on ${data.introDate}`,
        byUserId: v.uid || null,
      })
      .run();

    const target = await tx
      .update(campaignTargets)
      .set({ status: 'promoted', promotedProspectId: prospectId, promotedAt: now(), nextTouchDate: null, updatedAt: now() })
      .where(eq(campaignTargets.id, targetId))
      .returning()
      .get();

    await writeLeadgenAudit(tx, {
      actorUserId: v.uid,
      action: 'promote',
      entity: 'target',
      entityId: targetId,
      label: `${t.contactName} · ${t.companyName}`,
      detail: { prospectId, attachedToExisting: Boolean(attach), introKind: data.introKind, introDate: data.introDate },
    });
    return { target, prospectId, attachedToExisting: Boolean(attach) };
  });
}

/** The activity history of one target, newest first. */
export async function targetTimeline(v: Viewer, targetId: number) {
  await loadTarget(v, targetId);
  return db
    .select({
      id: activities.id,
      type: activities.type,
      activityDate: activities.activityDate,
      outcome: activities.outcome,
      notes: activities.notes,
      nextFollowUp: activities.nextFollowUp,
      byName: users.name,
    })
    .from(activities)
    .leftJoin(users, eq(activities.byUserId, users.id))
    .where(eq(activities.targetId, targetId))
    .orderBy(desc(activities.activityDate), desc(activities.id))
    .all();
}

export type AssignResult = { done: number[]; skipped: { id: number; reason: string }[]; missing: number[] };

/**
 * Give a batch of targets to one owner. A head (or Admin) distributes; a row
 * that is promoted, deactivated, or outside the viewer's reach is skipped with
 * its reason rather than failing the batch.
 */
export async function assignTargets(v: Viewer, ids: number[], ownerUserId: number | null): Promise<AssignResult> {
  if (ownerUserId !== null) {
    if (!(await canSetOwner(v, 'lead', ownerUserId))) throw new LeadgenError('You cannot assign this owner', 403);
    const u = await db.select({ role: users.role, active: users.active }).from(users).where(eq(users.id, ownerUserId)).get();
    if (!u || !u.active || u.role !== 'leadgen') throw new LeadgenError('The owner must be an active leadgen account');
  } else if (!(v.role === 'admin' || (v.role === 'leadgen' && v.isTeamLead))) {
    throw new LeadgenError('Only a Leadgen head or Admin can clear owners', 403);
  }
  const unique = [...new Set(ids)];
  const rows = await db.select().from(campaignTargets).where(inArray(campaignTargets.id, unique)).all();
  const found = new Map(rows.map((r) => [r.id, r]));
  const result: AssignResult = { done: [], skipped: [], missing: unique.filter((id) => !found.has(id)) };
  const toUpdate: number[] = [];
  for (const row of rows) {
    const access = await targetAccessFor(v, row.ownerUserId);
    if (!access.read) {
      result.missing.push(row.id);
    } else if (!access.edit) {
      result.skipped.push({ id: row.id, reason: 'You cannot edit this target' });
    } else if (row.status === 'promoted') {
      result.skipped.push({ id: row.id, reason: 'Already promoted' });
    } else if (row.deactivatedAt) {
      result.skipped.push({ id: row.id, reason: 'Deactivated' });
    } else {
      toUpdate.push(row.id);
    }
  }
  if (toUpdate.length) {
    await db
      .update(campaignTargets)
      .set({ ownerUserId, updatedAt: now() })
      .where(inArray(campaignTargets.id, toUpdate))
      .run();
    result.done = toUpdate;
  }
  return result;
}

/** Who may import into a campaign: whoever may edit it, while it is live. */
export async function assertCanImport(v: Viewer, campaignId: number) {
  const c = await db.select().from(campaigns).where(eq(campaigns.id, campaignId)).get();
  if (!c) throw new LeadgenError('Campaign not found', 404);
  const access = await campaignAccessFor(v, c.ownerUserId);
  if (!access.read) throw new LeadgenError('Campaign not found', 404);
  if (!access.edit) throw new LeadgenError('You cannot load contacts into this campaign', 403);
  if (c.deactivatedAt) throw new LeadgenError('This campaign is deactivated', 409);
  return c;
}

/**
 * Write an import plan as cold targets, plus one campaign_imports row, in one
 * transaction. Owners named in the file ("Assigned to") are resolved by name;
 * an unmatched name falls back to the default, and left empty the target is
 * unowned, which is the normal case for a list a researcher loads and a head
 * then distributes. Clients are left alone and bad rows are reported, not
 * written, exactly as the preview said.
 */
export async function commitTargetImport(
  v: Viewer,
  campaignId: number,
  plan: ImportPlan,
  opts: { fileName: string; defaultOwnerUserId: number | null; defaultLocation: string | null },
) {
  await assertCanImport(v, campaignId);
  const staff = await db.select({ id: users.id, name: users.name }).from(users).all();
  const byName = new Map(staff.map((u) => [u.name.trim().toLowerCase(), u.id]));
  const resolveOwner = (named: string | null): number | null =>
    (named ? (byName.get(named.trim().toLowerCase()) ?? null) : null) ?? opts.defaultOwnerUserId;

  return db.transaction(async (tx) => {
    let targetsCreated = 0;
    for (const company of plan.companies) {
      if (company.action === 'error' || company.action === 'client') continue;
      for (const contact of company.contacts) {
        if (contact.action !== 'create') continue;
        await tx
          .insert(campaignTargets)
          .values({
            campaignId,
            companyName: company.companyName,
            contactName: contact.name,
            designation: contact.designation,
            email: contact.email,
            mobile: contact.mobile,
            linkedin: contact.linkedin,
            location: contact.location ?? company.location ?? opts.defaultLocation,
            insight: contact.insight ?? company.insight,
            remarks: contact.notes,
            ownerUserId: resolveOwner(contact.owner ?? company.owner),
            status: 'new',
            createdByUserId: v.uid || null,
          })
          .run();
        targetsCreated++;
      }
    }
    const log = await tx
      .insert(campaignImports)
      .values({
        campaignId,
        fileName: opts.fileName,
        rowCount: plan.counts.rows,
        targetsCreated,
        prospectsMatched: plan.counts.companiesMatched,
        rowsSkipped: plan.counts.contactsSkipped,
        rowsFailed: plan.counts.rowsFailed,
        byUserId: v.uid || null,
      })
      .returning()
      .get();
    return { targetsCreated, importId: log.id };
  });
}

export type CampaignFunnel = {
  targets: number;
  reached: number;
  positive: number;
  promoted: number;
  leads: number;
  onBoard: number;
};

/**
 * The cold-to-board funnel per campaign, computed on read like campaignResults.
 *  - targets: people loaded and not deactivated
 *  - reached: targets with at least one touch
 *  - positive: targets with a positive response on file (kept after promotion)
 *  - promoted: targets that became a prospect
 *  - leads / onBoard: leads on this campaign's prospects, and those that
 *    reached the pipeline board
 * Deactivated targets are left out of every figure.
 */
export async function funnelByCampaign(campaignIds: number[]): Promise<Map<number, CampaignFunnel>> {
  const out = new Map<number, CampaignFunnel>();
  for (const id of campaignIds) out.set(id, { targets: 0, reached: 0, positive: 0, promoted: 0, leads: 0, onBoard: 0 });
  if (!campaignIds.length) return out;

  const targets = await db
    .select({ id: campaignTargets.id, campaignId: campaignTargets.campaignId, status: campaignTargets.status, touchCount: campaignTargets.touchCount })
    .from(campaignTargets)
    .where(and(inArray(campaignTargets.campaignId, campaignIds), isNull(campaignTargets.deactivatedAt)))
    .all();
  const byTarget = new Map(targets.map((t) => [t.id, t.campaignId]));
  for (const t of targets) {
    const f = out.get(t.campaignId)!;
    f.targets++;
    if (t.touchCount > 0) f.reached++;
    if (t.status === 'promoted') f.promoted++;
  }

  if (byTarget.size) {
    const acts = await db
      .select({ targetId: activities.targetId, outcome: activities.outcome })
      .from(activities)
      .where(inArray(activities.targetId, [...byTarget.keys()]))
      .all();
    const seen = new Set<number>();
    for (const a of acts) {
      if (a.targetId === null || seen.has(a.targetId) || !isPositiveOutcome(a.outcome)) continue;
      seen.add(a.targetId);
      out.get(byTarget.get(a.targetId)!)!.positive++;
    }
  }

  const ps = await db
    .select({ id: prospects.id, campaignId: prospects.campaignId })
    .from(prospects)
    .where(and(inArray(prospects.campaignId, campaignIds), isNull(prospects.deactivatedAt)))
    .all();
  if (ps.length) {
    const campaignOf = new Map(ps.map((p) => [p.id, p.campaignId!]));
    const ls = await db
      .select({ id: leads.id, prospectId: leads.prospectId, status: leads.status })
      .from(leads)
      .where(and(inArray(leads.prospectId, [...campaignOf.keys()]), isNull(leads.deactivatedAt)))
      .all();
    const onBoard = new Set(
      ls.length
        ? (
            await db
              .select({ leadId: opportunities.leadId })
              .from(opportunities)
              .where(inArray(opportunities.leadId, ls.map((l) => l.id)))
              .all()
          ).map((o) => o.leadId)
        : [],
    );
    for (const l of ls) {
      const f = out.get(campaignOf.get(l.prospectId!)!);
      if (!f) continue;
      f.leads++;
      if (onBoard.has(l.id)) f.onBoard++;
    }
  }
  return out;
}
