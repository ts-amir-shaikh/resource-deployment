import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DDL } from '@/lib/ddl';
import type { Viewer } from '@/lib/session';

/**
 * M75 against a scratch libSQL file with mock rows: who may deactivate, what
 * blocks it, that bulk never fails as a whole, that deactivated rows leave
 * every list and count, and that permanent delete is Admin-only, two-step and
 * leaves no orphans.
 */

const viewer = (role: string, uid: number, isTeamLead = false) => ({ role, uid, isTeamLead, name: `u${uid}` }) as unknown as Viewer;
const ADMIN = viewer('admin', 1);
const GAURI = viewer('leadgen', 2, true);
const SHOEB = viewer('leadgen', 3);
const SALES = viewer('sales', 5);

type Life = typeof import('@/lib/leadgen-lifecycle');
type Lg = typeof import('@/lib/leadgen');
type Tg = typeof import('@/lib/leadgen-targets');
let life: Life;
let lg: Lg;
let tg: Tg;
let client: Client;
const run = (sql: string, args: (string | number | null)[] = []) => client.execute({ sql, args });
const count = async (table: string, where = '1=1') => Number((await run(`SELECT count(*) n FROM ${table} WHERE ${where}`)).rows[0].n);

const STATUS = (ids: number[], action: 'deactivate' | 'reactivate', extra: { reason?: string; dryRun?: boolean } = {}) => ({
  ids,
  action,
  reason: extra.reason,
  dryRun: extra.dryRun ?? false,
});
const DEL = (ids: number[], extra: { confirm?: boolean; dryRun?: boolean } = {}) => ({
  ids,
  reason: undefined,
  confirm: extra.confirm ?? true,
  dryRun: extra.dryRun ?? false,
});

async function reset() {
  for (const t of ['leadgen_audit_log', 'activities', 'opportunities', 'leads', 'prospect_contacts', 'campaign_targets', 'campaign_imports', 'prospects', 'campaigns']) {
    await run(`DELETE FROM ${t}`);
  }
  await run("INSERT INTO campaigns (id, name, owner_user_id, status) VALUES (1, 'Fintech', 3, 'active'), (2, 'Retail', 3, 'active')");
  await run("INSERT INTO prospects (id, company_name, owner_user_id, campaign_id, stage) VALUES (1, 'Acme', 3, 1, 'qualified'), (2, 'Beta', 3, 1, 'new'), (3, 'Gamma', 5, NULL, 'new'), (4, 'Delta', 3, NULL, 'new')");
  await run("INSERT INTO prospect_contacts (prospect_id, name, email, is_primary) VALUES (1, 'Asha', 'a@acme.test', 1), (2, 'Ben', 'b@beta.test', 1)");
  await run("INSERT INTO leads (id, prospect_id, company_name, title, status, lead_owner_user_id) VALUES (1, 1, 'Acme', 'Java team', 'open', 3), (2, 2, 'Beta', 'Go team', 'requirement_raised', 3)");
  await run("INSERT INTO opportunities (id, company_name, title, stage, prospect_id, lead_id, share_token) VALUES (1, 'Beta', 'Go team', 'interview', 2, 2, 't1')");
  await run("INSERT INTO campaign_targets (id, campaign_id, company_name, contact_name, owner_user_id, status, touch_count) VALUES (1, 1, 'Newco', 'Nina', 3, 'in_outreach', 1), (2, 1, 'Newco', 'Omar', 3, 'promoted', 2), (3, 2, 'Other', 'Olga', 3, 'new', 0)");
  await run("UPDATE campaign_targets SET promoted_prospect_id = 2 WHERE id = 2");
  await run("INSERT INTO activities (prospect_id, lead_id, campaign_id, type, activity_date, outcome) VALUES (1, NULL, 1, 'call', '2026-12-01', 'interested')");
  await run("INSERT INTO activities (target_id, campaign_id, type, activity_date, outcome) VALUES (1, 1, 'email', '2026-12-01', 'follow_up')");
  await run("INSERT INTO activities (target_id, prospect_id, campaign_id, type, activity_date, outcome) VALUES (2, 2, 1, 'meeting', '2026-12-02', 'meeting_booked')");
}

beforeAll(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'leadgen-lifecycle-'));
  const url = `file:${path.join(dir, 'scratch.db')}`;
  client = createClient({ url });
  await client.executeMultiple(DDL);
  process.env.TURSO_DATABASE_URL = url;
  process.env.TURSO_AUTH_TOKEN = '';
  delete (globalThis as { __db?: unknown }).__db;
  for (const [id, name, role, lead] of [
    [1, 'Admin', 'admin', 0],
    [2, 'Gauri', 'leadgen', 1],
    [3, 'Shoeb', 'leadgen', 0],
    [4, 'Other', 'leadgen', 0],
    [5, 'Sam', 'sales', 0],
  ] as const) {
    await run("INSERT INTO users (id, name, username, password_hash, password_salt, role, is_team_lead) VALUES (?, ?, ?, 'x', 'x', ?, ?)", [id, name, name.toLowerCase(), role, lead]);
  }
  life = await import('@/lib/leadgen-lifecycle');
  lg = await import('@/lib/leadgen');
  tg = await import('@/lib/leadgen-targets');
});
beforeEach(reset);
afterAll(() => {
  delete (globalThis as { __db?: unknown }).__db;
});

describe('M75 who may deactivate', () => {
  it('a Leadgen member and Sales cannot, however they ask', async () => {
    await expect(life.bulkStatus(SHOEB, 'prospect', STATUS([2], 'deactivate'))).rejects.toMatchObject({ status: 403 });
    await expect(life.bulkStatus(SALES, 'campaign', STATUS([1], 'deactivate'))).rejects.toMatchObject({ status: 403 });
    expect(await count('prospects', 'deactivated_at IS NOT NULL')).toBe(0);
  });

  it('the Leadgen head and Admin can', async () => {
    const r = await life.bulkStatus(GAURI, 'prospect', STATUS([4], 'deactivate', { reason: 'wrong company' }));
    expect(r).toMatchObject({ done: [4], skipped: [], missing: [], dryRun: false });
    const row = (await run('SELECT * FROM prospects WHERE id = 4')).rows[0];
    expect(row.deactivated_at).toBeTruthy();
    expect(Number(row.deactivated_by_user_id)).toBe(2);
    expect(row.deactivated_reason).toBe('wrong company');
    await expect(life.bulkStatus(ADMIN, 'campaign', STATUS([2], 'deactivate'))).resolves.toMatchObject({ done: [2] });
  });

  it('a head cannot reach a row owned outside the Leadgen team: it is simply missing', async () => {
    const r = await life.bulkStatus(GAURI, 'prospect', STATUS([3], 'deactivate')); // owned by a salesperson
    expect(r).toMatchObject({ done: [], missing: [3] });
    expect(await life.bulkStatus(ADMIN, 'prospect', STATUS([3], 'deactivate'))).toMatchObject({ done: [3] });
  });
});

describe('M75 what blocks a deactivate, and bulk never fails as a whole', () => {
  it('reports a done, a blocked and a missing row together', async () => {
    // 1 has an open lead, 2 has a lead already on a live requirement, 3 is free, 99 does not exist
    const r = await life.bulkStatus(ADMIN, 'prospect', STATUS([1, 2, 3, 99], 'deactivate'));
    expect(r.done).toEqual([3]);
    expect(r.missing).toEqual([99]);
    expect(r.skipped.map((s) => s.id).sort()).toEqual([1, 2]);
    expect(r.skipped.every((s) => /open lead/.test(s.reason))).toBe(true);
  });

  it('a lead with a live requirement stays; once the requirement is won it can go', async () => {
    expect((await life.bulkStatus(ADMIN, 'lead', STATUS([1, 2], 'deactivate'))).skipped).toEqual([
      { id: 2, reason: 'Its requirement is still live on the pipeline board.' },
    ]);
    await run("UPDATE opportunities SET stage = 'won'");
    expect((await life.bulkStatus(ADMIN, 'lead', STATUS([2], 'deactivate'))).done).toEqual([2]);
  });

  it('once its lead is gone the prospect can be deactivated', async () => {
    await life.bulkStatus(ADMIN, 'lead', STATUS([1], 'deactivate'));
    expect((await life.bulkStatus(ADMIN, 'prospect', STATUS([1], 'deactivate'))).done).toEqual([1]);
  });

  it('a promoted target and an already deactivated row are skipped with a reason', async () => {
    const first = await life.bulkStatus(ADMIN, 'target', STATUS([1, 2], 'deactivate'));
    expect(first.done).toEqual([1]);
    expect(first.skipped).toEqual([{ id: 2, reason: 'Already promoted to a prospect.' }]);
    expect((await life.bulkStatus(ADMIN, 'target', STATUS([1], 'deactivate'))).skipped[0].reason).toBe('Already deactivated.');
  });

  it('deactivating a campaign leaves its promoted prospects alone', async () => {
    await life.bulkStatus(ADMIN, 'campaign', STATUS([1], 'deactivate'));
    expect(await count('prospects', 'deactivated_at IS NOT NULL')).toBe(0);
    expect(await count('campaign_targets', 'deactivated_at IS NOT NULL')).toBe(0); // hidden by the join, not rewritten
    expect((await tg.listTargets(ADMIN, 1)).length).toBe(0);
    expect((await tg.listTargets(ADMIN, 1, { includeDeactivated: true })).length).toBe(2);
  });

  it('a dry run answers exactly as the real run would, and writes nothing', async () => {
    const preview = await life.bulkStatus(ADMIN, 'prospect', STATUS([1, 3], 'deactivate', { dryRun: true }));
    expect(preview).toMatchObject({ dryRun: true, done: [3] });
    expect(preview.skipped.map((s) => s.id)).toEqual([1]);
    expect(await count('prospects', 'deactivated_at IS NOT NULL')).toBe(0);
    expect(await count('leadgen_audit_log')).toBe(0);
    const real = await life.bulkStatus(ADMIN, 'prospect', STATUS([1, 3], 'deactivate'));
    expect(real.done).toEqual(preview.done);
    expect(real.skipped).toEqual(preview.skipped);
  });

  it('reactivate by Admin clears the deactivation fields', async () => {
    await life.bulkStatus(ADMIN, 'prospect', STATUS([3], 'deactivate', { reason: 'dup' }));
    const r = await life.bulkStatus(ADMIN, 'prospect', STATUS([3, 2], 'reactivate'));
    expect(r.done).toEqual([3]);
    expect(r.skipped).toEqual([{ id: 2, reason: 'Not deactivated.' }]);
    const row = (await run('SELECT * FROM prospects WHERE id = 3')).rows[0];
    expect([row.deactivated_at, row.deactivated_by_user_id, row.deactivated_reason]).toEqual([null, null, null]);
  });

  it('every deactivate and reactivate is audited with who, what and why', async () => {
    await life.bulkStatus(GAURI, 'prospect', STATUS([4], 'deactivate', { reason: 'duplicate of Acme' }));
    await life.bulkStatus(GAURI, 'prospect', STATUS([4], 'reactivate'));
    const rows = (await run("SELECT * FROM leadgen_audit_log WHERE entity = 'prospect' ORDER BY id")).rows;
    expect(rows.map((r) => r.action)).toEqual(['deactivate', 'reactivate']);
    expect(rows[0]).toMatchObject({ entity_label: 'Delta', reason: 'duplicate of Acme' });
    expect(Number(rows[0].actor_user_id)).toBe(2);
  });
});

describe('M75 deactivated rows leave every list and count, and go read-only', () => {
  it('prospects, leads, campaigns, pickers, follow-ups and the funnel', async () => {
    await run("UPDATE activities SET next_follow_up = '2020-01-01' WHERE prospect_id = 1 AND target_id IS NULL");
    expect((await lg.followUpsDue(ADMIN)).length).toBe(1);
    await life.bulkStatus(ADMIN, 'lead', STATUS([1], 'deactivate'));
    await life.bulkStatus(ADMIN, 'campaign', STATUS([2], 'deactivate'));
    await life.bulkStatus(ADMIN, 'prospect', STATUS([3], 'deactivate'));

    expect((await lg.listLeads(ADMIN)).map((l) => l.id)).toEqual([2]);
    expect((await lg.listLeads(ADMIN, { includeDeactivated: true })).map((l) => l.id).sort()).toEqual([1, 2]);
    expect((await lg.listCampaigns()).map((c) => c.id)).toEqual([1]);
    expect((await lg.listCampaigns({ includeDeactivated: true })).length).toBe(2);
    expect((await lg.campaignOptions()).map((c) => c.id)).toEqual([1]);
    expect((await lg.listProspects(ADMIN)).map((p) => p.id).sort()).toEqual([1, 2, 4]);
    expect((await lg.listProspects(ADMIN, { includeDeactivated: true })).length).toBe(4);

    await life.bulkStatus(ADMIN, 'lead', STATUS([1], 'reactivate'));
    await life.bulkStatus(ADMIN, 'prospect', STATUS([1], 'deactivate')).catch(() => undefined);
    await run("UPDATE leads SET deactivated_at = '2026-12-01' WHERE id = 1");
    await life.bulkStatus(ADMIN, 'prospect', STATUS([1], 'deactivate'));
    expect((await lg.followUpsDue(ADMIN)).length).toBe(0); // its prospect is deactivated

    const f = (await tg.funnelByCampaign([1, 2])).get(2)!;
    expect(f.targets).toBe(1);
  });

  it('refuses edits on a deactivated campaign and prospect', async () => {
    await life.bulkStatus(ADMIN, 'campaign', STATUS([2], 'deactivate'));
    await life.bulkStatus(ADMIN, 'prospect', STATUS([3], 'deactivate'));
    await expect(
      lg.updateCampaign(ADMIN, 2, { name: 'Renamed', channel: 'mixed', status: 'active', segment: undefined, startDate: undefined, endDate: undefined, ownerUserId: undefined, notes: undefined } as never),
    ).rejects.toMatchObject({ status: 409 });
    await expect(lg.addContact(ADMIN, 3, { name: 'Zed', isPrimary: false } as never)).rejects.toMatchObject({ status: 409 });
    await expect(tg.assertCanImport(ADMIN, 2)).rejects.toMatchObject({ status: 409 });
  });
});

describe('M75 permanent delete', () => {
  it('is Admin’s alone: not the Leadgen head, not a member', async () => {
    await life.bulkStatus(ADMIN, 'prospect', STATUS([3], 'deactivate'));
    await expect(life.bulkDelete(GAURI, 'prospect', DEL([3]))).rejects.toMatchObject({ status: 403 });
    await expect(life.bulkDelete(SHOEB, 'prospect', DEL([3]))).rejects.toMatchObject({ status: 403 });
    expect(await count('prospects', 'id = 3')).toBe(1);
  });

  it('needs the row to be deactivated first, and the confirmation', async () => {
    const r = await life.bulkDelete(ADMIN, 'prospect', DEL([3]));
    expect(r.done).toEqual([]);
    expect(r.skipped[0].reason).toMatch(/Deactivate it first/);
    await life.bulkStatus(ADMIN, 'prospect', STATUS([3], 'deactivate'));
    await expect(life.bulkDelete(ADMIN, 'prospect', DEL([3], { confirm: false }))).rejects.toThrow(/Confirm/);
    expect(await count('prospects', 'id = 3')).toBe(1);
  });

  it('a dry run lists what would be deleted and deletes nothing', async () => {
    await life.bulkStatus(ADMIN, 'prospect', STATUS([3], 'deactivate'));
    const r = await life.bulkDelete(ADMIN, 'prospect', DEL([3], { dryRun: true, confirm: false }));
    expect(r).toMatchObject({ dryRun: true, done: [3] });
    expect(await count('prospects', 'id = 3')).toBe(1);
    expect(await count('leadgen_audit_log', "action = 'delete'")).toBe(0);
  });

  it('refuses a prospect that still has leads, and a lead on the pipeline board', async () => {
    await run("UPDATE prospects SET deactivated_at = '2026-12-01' WHERE id IN (1, 2)");
    await run("UPDATE leads SET deactivated_at = '2026-12-01' WHERE id IN (1, 2)");
    const p = await life.bulkDelete(ADMIN, 'prospect', DEL([1, 2]));
    expect(p.done).toEqual([]);
    expect(p.skipped.map((s) => s.reason).sort()).toEqual(['Has leads; delete those first.', 'Linked to a requirement on the pipeline board.']);
    const l = await life.bulkDelete(ADMIN, 'lead', DEL([1, 2]));
    expect(l.done).toEqual([1]); // lead 1 never reached the board
    expect(l.skipped).toEqual([{ id: 2, reason: 'Linked to a requirement on the pipeline board.' }]);
  });

  it('deleting a prospect removes its contacts and history and leaves no dangling target link', async () => {
    await life.bulkStatus(ADMIN, 'lead', STATUS([1], 'deactivate'));
    await life.bulkDelete(ADMIN, 'lead', DEL([1]));
    await life.bulkStatus(ADMIN, 'prospect', STATUS([1], 'deactivate'));
    const r = await life.bulkDelete(ADMIN, 'prospect', DEL([1]));
    expect(r.done).toEqual([1]);
    expect(await count('prospects', 'id = 1')).toBe(0);
    expect(await count('prospect_contacts', 'prospect_id = 1')).toBe(0);
    expect(await count('activities', 'prospect_id = 1')).toBe(0);
    const audit = (await run("SELECT * FROM leadgen_audit_log WHERE action = 'delete' AND entity = 'prospect'")).rows[0];
    expect(audit).toMatchObject({ entity_label: 'Acme' });
    expect(JSON.parse(String(audit.detail))).toEqual({ activities: 1, contacts: 1 });
  });

  it('deleting a campaign removes its targets and imports, keeps its promoted prospect and its history', async () => {
    await run("INSERT INTO campaign_imports (campaign_id, file_name) VALUES (1, 'apollo.csv')");
    await life.bulkStatus(ADMIN, 'campaign', STATUS([1], 'deactivate'));
    const r = await life.bulkDelete(ADMIN, 'campaign', DEL([1]));
    expect(r.done).toEqual([1]);
    expect(await count('campaigns', 'id = 1')).toBe(0);
    expect(await count('campaign_targets', 'campaign_id = 1')).toBe(0);
    expect(await count('campaign_imports', 'campaign_id = 1')).toBe(0);
    // Prospects stay, detached. The promoted target's meeting stays on its prospect, minus the dead links.
    expect(await count('prospects', 'id IN (1, 2) AND campaign_id IS NULL')).toBe(2);
    const kept = (await run("SELECT * FROM activities WHERE type = 'meeting'")).rows[0];
    expect(kept.target_id).toBeNull();
    expect(kept.campaign_id).toBeNull();
    expect(Number(kept.prospect_id)).toBe(2);
    expect(await count('activities', 'target_id = 1')).toBe(0); // the unpromoted target's touches went with it
    const audit = (await run("SELECT * FROM leadgen_audit_log WHERE action = 'delete' AND entity = 'campaign'")).rows[0];
    expect(JSON.parse(String(audit.detail))).toMatchObject({ targets: 2, imports: 1, prospectsDetached: 2 });
  });

  it('deleting a promoted target keeps its touches as the prospect’s history', async () => {
    await run("UPDATE campaign_targets SET deactivated_at = '2026-12-01' WHERE id = 2");
    const r = await life.bulkDelete(ADMIN, 'target', DEL([2]));
    expect(r.done).toEqual([2]);
    expect(await count('activities', "type = 'meeting' AND target_id IS NULL AND prospect_id = 2")).toBe(1);
  });
});
