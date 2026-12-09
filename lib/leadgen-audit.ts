import { leadgenAuditLog } from '@/lib/schema';
import type { Executor } from '@/lib/db';

/**
 * M71: the record of who promoted, moved, deactivated, reactivated or deleted
 * what. Written through the caller's handle so it commits or rolls back with
 * the change it describes: an action that is audited has happened, and one
 * that has happened is audited. `label` is a snapshot of the name because a
 * hard delete removes the row it points at.
 */
export type LeadgenAuditAction =
  | 'promote'
  | 'move_to_board'
  | 'deactivate'
  | 'reactivate'
  | 'delete';

export type LeadgenAuditRecord = {
  actorUserId: number;
  action: LeadgenAuditAction;
  entity: 'campaign' | 'prospect' | 'lead' | 'target';
  entityId: number;
  label?: string | null;
  reason?: string | null;
  detail?: Record<string, unknown>;
};

export async function writeLeadgenAudit(tx: Executor, rec: LeadgenAuditRecord): Promise<void> {
  await tx.insert(leadgenAuditLog).values({
    actorUserId: rec.actorUserId,
    action: rec.action,
    entity: rec.entity,
    entityId: rec.entityId,
    entityLabel: rec.label ?? null,
    reason: rec.reason?.trim() || null,
    detail: rec.detail ? JSON.stringify(rec.detail) : null,
  });
}
