import 'server-only';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { db, type Executor } from './db';
import {
  activities,
  campaignImports,
  campaignTargets,
  campaigns,
  leads,
  opportunities,
  prospectContacts,
  prospects,
} from './schema';
import { LeadgenError } from './leadgen';
import { writeLeadgenAudit } from './leadgen-audit';
import { campaignAccessFor, leadAccessFor, prospectAccessFor, targetAccessFor } from './leadgen-ownership';
import {
  canDeactivate,
  canHardDelete,
  deactivateBlock,
  deleteBlock,
  reactivateBlock,
  type LeadgenEntity,
} from './leadgen-rules';
import type { bulkDeleteSchema, bulkStatusSchema } from './validations';
import type { Viewer } from './session';

/**
 * M75: deactivate, reactivate and hard-delete campaigns, prospects, leads and
 * cold targets, one at a time or in bulk through the same code path.
 *
 * Deactivate is the normal removal: reversible, kept out of every list and
 * count, and refused where something live depends on the row. Hard delete is
 * Admin's clean-up and is only allowed on a row that is already deactivated.
 * A request is never all-or-nothing: each row either happens or comes back in
 * `skipped` with its reason, and `dryRun` returns the same answer without
 * writing, which is what the confirmation dialog shows.
 *
 * "Out of reach" rows are reported as `missing`, like everywhere in leadgen:
 * a head learns nothing about a row outside their team by asking for it.
 */

type StatusInput = z.output<typeof bulkStatusSchema>;
type DeleteInput = z.output<typeof bulkDeleteSchema>;

export type BulkResult = {
  dryRun: boolean;
  done: number[];
  skipped: { id: number; reason: string }[];
  missing: number[];
};

const now = () => new Date().toISOString();

/** What the rules need to know about one row, whatever its table. */
type Subject = {
  id: number;
  label: string;
  deactivatedAt: string | null;
  promoted?: boolean;
};

const scalar = async (q: Promise<{ n: number } | undefined>) => Number((await q)?.n ?? 0);

/**
 * Load the rows the viewer may act on, with a readable label. Anything the
 * viewer cannot reach is simply not returned, so the caller reports it missing.
 */
async function loadSubjects(v: Viewer, entity: LeadgenEntity, ids: number[]): Promise<Subject[]> {
  const out: Subject[] = [];
  if (entity === 'campaign') {
    const rows = await db.select().from(campaigns).where(inArray(campaigns.id, ids)).all();
    for (const r of rows) {
      if ((await campaignAccessFor(v, r.ownerUserId)).edit) out.push({ id: r.id, label: r.name, deactivatedAt: r.deactivatedAt });
    }
  } else if (entity === 'prospect') {
    const rows = await db.select().from(prospects).where(inArray(prospects.id, ids)).all();
    for (const r of rows) {
      if ((await prospectAccessFor(v, r.ownerUserId)).edit) out.push({ id: r.id, label: r.companyName, deactivatedAt: r.deactivatedAt });
    }
  } else if (entity === 'lead') {
    const rows = await db.select().from(leads).where(inArray(leads.id, ids)).all();
    for (const r of rows) {
      if ((await leadAccessFor(v, r)).read) out.push({ id: r.id, label: `${r.title} · ${r.companyName}`, deactivatedAt: r.deactivatedAt });
    }
  } else {
    const rows = await db.select().from(campaignTargets).where(inArray(campaignTargets.id, ids)).all();
    for (const r of rows) {
      if ((await targetAccessFor(v, r.ownerUserId)).edit) {
        out.push({ id: r.id, label: `${r.contactName} · ${r.companyName}`, deactivatedAt: r.deactivatedAt, promoted: r.status === 'promoted' });
      }
    }
  }
  return out;
}

/** What still depends on the row: open leads for a prospect, a live requirement for a lead. */
async function liveDownstream(tx: Executor, entity: LeadgenEntity, id: number): Promise<number> {
  if (entity === 'prospect') {
    return scalar(
      tx
        .select({ n: sql<number>`count(*)` })
        .from(leads)
        .where(and(eq(leads.prospectId, id), sql`${leads.deactivatedAt} is null`, notInArray(leads.status, ['closed_lost'])))
        .get(),
    );
  }
  if (entity === 'lead') {
    return scalar(
      tx
        .select({ n: sql<number>`count(*)` })
        .from(opportunities)
        .where(and(eq(opportunities.leadId, id), notInArray(opportunities.stage, ['won', 'lost', 'hold'])))
        .get(),
    );
  }
  return 0;
}

const TABLE = { campaign: campaigns, prospect: prospects, lead: leads, target: campaignTargets } as const;

function unique(ids: number[]) {
  return [...new Set(ids)];
}

export async function bulkStatus(v: Viewer, entity: LeadgenEntity, data: StatusInput): Promise<BulkResult> {
  if (!canDeactivate(v)) throw new LeadgenError('Only Admin and the Leadgen head can deactivate or reactivate', 403);
  const ids = unique(data.ids);
  const subjects = await loadSubjects(v, entity, ids);
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const result: BulkResult = { dryRun: data.dryRun, done: [], skipped: [], missing: ids.filter((id) => !byId.has(id)) };

  const apply: Subject[] = [];
  for (const s of subjects) {
    const reason =
      data.action === 'deactivate'
        ? deactivateBlock(entity, {
            deactivatedAt: s.deactivatedAt,
            promoted: s.promoted,
            liveDownstream: await liveDownstream(db, entity, s.id),
          })
        : reactivateBlock({ deactivatedAt: s.deactivatedAt });
    if (reason) result.skipped.push({ id: s.id, reason });
    else apply.push(s);
  }

  if (!data.dryRun && apply.length) {
    const table = TABLE[entity];
    await db.transaction(async (tx) => {
      for (const s of apply) {
        // The guard is in the UPDATE too, so two people acting at once cannot both "succeed".
        const changed = await tx
          .update(table)
          .set(
            data.action === 'deactivate'
              ? { deactivatedAt: now(), deactivatedByUserId: v.uid || null, deactivatedReason: data.reason ?? null }
              : { deactivatedAt: null, deactivatedByUserId: null, deactivatedReason: null },
          )
          .where(
            and(
              eq(table.id, s.id),
              data.action === 'deactivate' ? sql`${table.deactivatedAt} is null` : sql`${table.deactivatedAt} is not null`,
            ),
          )
          .returning({ id: table.id })
          .get();
        if (!changed) {
          result.skipped.push({ id: s.id, reason: 'Changed by someone else just now' });
          continue;
        }
        await writeLeadgenAudit(tx, {
          actorUserId: v.uid,
          action: data.action,
          entity,
          entityId: s.id,
          label: s.label,
          reason: data.reason,
        });
        result.done.push(s.id);
      }
    });
  } else if (data.dryRun) {
    result.done = apply.map((s) => s.id);
  }
  return result;
}

async function linkedOpportunities(tx: Executor, entity: LeadgenEntity, id: number): Promise<number> {
  if (entity === 'prospect') {
    return scalar(tx.select({ n: sql<number>`count(*)` }).from(opportunities).where(eq(opportunities.prospectId, id)).get());
  }
  if (entity === 'lead') {
    return scalar(tx.select({ n: sql<number>`count(*)` }).from(opportunities).where(eq(opportunities.leadId, id)).get());
  }
  return 0;
}

/** Remove one row and what only exists because of it, in dependency order. */
async function removeOne(tx: Executor, entity: LeadgenEntity, s: Subject): Promise<Record<string, number>> {
  const gone: Record<string, number> = {};
  const count = (r: { rowsAffected?: number }) => Number(r.rowsAffected ?? 0);

  if (entity === 'target') {
    // A promoted target's touches are now the prospect's history: keep them, drop only the link.
    gone.activities = count(
      s.promoted
        ? await tx.update(activities).set({ targetId: null }).where(eq(activities.targetId, s.id)).run()
        : await tx.delete(activities).where(eq(activities.targetId, s.id)).run(),
    );
    await tx.delete(campaignTargets).where(eq(campaignTargets.id, s.id)).run();
  } else if (entity === 'lead') {
    gone.activities = count(await tx.delete(activities).where(eq(activities.leadId, s.id)).run());
    await tx.delete(leads).where(eq(leads.id, s.id)).run();
  } else if (entity === 'prospect') {
    gone.activities = count(await tx.delete(activities).where(eq(activities.prospectId, s.id)).run());
    gone.contacts = count(await tx.delete(prospectContacts).where(eq(prospectContacts.prospectId, s.id)).run());
    await tx.update(campaignTargets).set({ promotedProspectId: null }).where(eq(campaignTargets.promotedProspectId, s.id)).run();
    await tx.delete(prospects).where(eq(prospects.id, s.id)).run();
  } else {
    const ts = await tx.select({ id: campaignTargets.id, status: campaignTargets.status }).from(campaignTargets).where(eq(campaignTargets.campaignId, s.id)).all();
    const promoted = ts.filter((t) => t.status === 'promoted').map((t) => t.id);
    const rest = ts.filter((t) => t.status !== 'promoted').map((t) => t.id);
    if (rest.length) await tx.delete(activities).where(inArray(activities.targetId, rest)).run();
    if (promoted.length) await tx.update(activities).set({ targetId: null }).where(inArray(activities.targetId, promoted)).run();
    gone.targets = count(await tx.delete(campaignTargets).where(eq(campaignTargets.campaignId, s.id)).run());
    gone.imports = count(await tx.delete(campaignImports).where(eq(campaignImports.campaignId, s.id)).run());
    // Promoted prospects outlive the campaign that found them; they only lose the link.
    gone.prospectsDetached = count(await tx.update(prospects).set({ campaignId: null }).where(eq(prospects.campaignId, s.id)).run());
    await tx.update(activities).set({ campaignId: null }).where(eq(activities.campaignId, s.id)).run();
    await tx.delete(campaigns).where(eq(campaigns.id, s.id)).run();
  }
  return gone;
}

export async function bulkDelete(v: Viewer, entity: LeadgenEntity, data: DeleteInput): Promise<BulkResult> {
  if (!canHardDelete(v)) throw new LeadgenError('Only Admin can delete permanently', 403);
  if (!data.dryRun && !data.confirm) throw new LeadgenError('Confirm the permanent delete');
  const ids = unique(data.ids);
  const subjects = await loadSubjects(v, entity, ids);
  const byId = new Map(subjects.map((s) => [s.id, s]));
  const result: BulkResult = { dryRun: data.dryRun, done: [], skipped: [], missing: ids.filter((id) => !byId.has(id)) };

  const apply: Subject[] = [];
  for (const s of subjects) {
    let reason = deleteBlock({ deactivatedAt: s.deactivatedAt, linkedOpportunities: await linkedOpportunities(db, entity, s.id) });
    if (!reason && entity === 'prospect') {
      const n = await scalar(db.select({ n: sql<number>`count(*)` }).from(leads).where(eq(leads.prospectId, s.id)).get());
      if (n > 0) reason = 'Has leads; delete those first.';
    }
    if (reason) result.skipped.push({ id: s.id, reason });
    else apply.push(s);
  }

  if (data.dryRun) {
    result.done = apply.map((s) => s.id);
    return result;
  }
  if (apply.length) {
    await db.transaction(async (tx) => {
      for (const s of apply) {
        const gone = await removeOne(tx, entity, s);
        await writeLeadgenAudit(tx, {
          actorUserId: v.uid,
          action: 'delete',
          entity,
          entityId: s.id,
          label: s.label,
          reason: data.reason,
          detail: gone,
        });
        result.done.push(s.id);
      }
    });
  }
  return result;
}
