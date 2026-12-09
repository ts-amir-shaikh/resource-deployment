import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DDL } from '@/lib/ddl';
import { autoMapHeaders, parseRows, planImport } from '@/lib/leadgen-import';
import type { Viewer } from '@/lib/session';

/**
 * M72 against a scratch libSQL file with mock people: the import writes cold
 * targets (never prospects), outreach moves status and counters together, the
 * ownership scope hides what a member does not own, and bulk assign reports
 * what it skipped. Nothing here touches the shared test database.
 */

const viewer = (role: string, uid: number, isTeamLead = false) => ({ role, uid, isTeamLead, name: `u${uid}` }) as unknown as Viewer;
const ADMIN = viewer('admin', 1);
const GAURI = viewer('leadgen', 2, true); // leadgen head
const SHOEB = viewer('leadgen', 3); // member who researches and imports
const OTHER = viewer('leadgen', 4); // another member
const SALES = viewer('sales', 5);
const TA = viewer('ta', 6);

type Lib = typeof import('@/lib/leadgen-targets');
let lib: Lib;
let client: Client;

const run = (sql: string, args: (string | number | null)[] = []) => client.execute({ sql, args });
const count = async (table: string, where = '1=1') => Number((await run(`SELECT count(*) n FROM ${table} WHERE ${where}`)).rows[0].n);

const HEADERS = ['Company', 'Full Name', 'Job Title', 'Email'];
const MAPPING = { 0: 'companyName', 1: 'contactName', 2: 'designation', 3: 'email' } as const;

async function importRows(v: Viewer, campaignId: number, body: string[][], file = 'apollo.csv') {
  const parsed = parseRows(body, { ...MAPPING });
  const [prospects, clients, contacts, targets] = await Promise.all([
    run('SELECT id, company_name name FROM prospects'),
    run('SELECT id, company_name name FROM clients'),
    run('SELECT prospect_id prospectId, name, email FROM prospect_contacts'),
    run('SELECT company_name companyName, contact_name name, email FROM campaign_targets WHERE campaign_id = ?', [campaignId]),
  ]);
  const plan = planImport(parsed, {
    prospects: prospects.rows.map((r) => ({ kind: 'prospect' as const, id: Number(r.id), name: String(r.name) })),
    clients: clients.rows.map((r) => ({ kind: 'client' as const, id: Number(r.id), name: String(r.name) })),
    contacts: contacts.rows.map((r) => ({ prospectId: Number(r.prospectId), name: String(r.name), email: (r.email as string) ?? null })),
    targets: targets.rows.map((r) => ({ companyName: String(r.companyName), name: String(r.name), email: (r.email as string) ?? null })),
  });
  const written = await lib.commitTargetImport(v, campaignId, plan, { fileName: file, defaultOwnerUserId: null, defaultLocation: null });
  return { plan, ...written };
}

beforeAll(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'leadgen-targets-'));
  const url = `file:${path.join(dir, 'scratch.db')}`;
  client = createClient({ url });
  await client.executeMultiple(DDL);
  process.env.TURSO_DATABASE_URL = url;
  process.env.TURSO_AUTH_TOKEN = '';
  delete (globalThis as { __db?: unknown }).__db;

  const users: [number, string, string, number][] = [
    [1, 'Admin', 'admin', 0],
    [2, 'Gauri', 'leadgen', 1],
    [3, 'Shoeb', 'leadgen', 0],
    [4, 'Other', 'leadgen', 0],
    [5, 'Sam', 'sales', 0],
    [6, 'Tara', 'ta', 0],
  ];
  for (const [id, name, role, lead] of users) {
    await run(
      "INSERT INTO users (id, name, username, password_hash, password_salt, role, is_team_lead) VALUES (?, ?, ?, 'x', 'x', ?, ?)",
      [id, name, name.toLowerCase(), role, lead],
    );
  }
  await run("INSERT INTO campaigns (id, name, owner_user_id, status) VALUES (1, 'Fintech Pune', 3, 'active')");
  await run("INSERT INTO campaigns (id, name, owner_user_id, status) VALUES (2, 'Retail', 4, 'active')");
  await run("INSERT INTO clients (id, company_name) VALUES (1, 'Zeta Bank')");
  await run("INSERT INTO prospects (id, company_name) VALUES (1, 'Beta Corp')");
  lib = await import('@/lib/leadgen-targets');
});

afterAll(() => {
  delete (globalThis as { __db?: unknown }).__db;
});

describe('M72 import loads cold targets, not prospects', () => {
  it('creates one target per person, leaves them unowned and writes no prospect', async () => {
    const r = await importRows(SHOEB, 1, [
      ['Acme Ltd', 'Asha Rao', 'CTO', 'asha@acme.test'],
      ['Acme Ltd', 'Ben Roy', 'VP Eng', 'ben@acme.test'],
      ['Beta Corp', 'Cara Shah', 'Head of IT', 'cara@beta.test'], // company is already a prospect
      ['Zeta Bank', 'Dev Rao', 'CIO', 'dev@zeta.test'], // company is already a client
      ['Acme Ltd', 'Asha Rao', 'CTO', 'asha@acme.test'], // same person twice in the file
      ['Gamma', '', 'CEO', 'x@gamma.test'], // no name
    ]);
    expect(r.targetsCreated).toBe(3);
    expect(r.plan.counts).toMatchObject({ contactsCreated: 3, rowsFailed: 1 });
    expect(await count('campaign_targets', 'campaign_id = 1')).toBe(3);
    expect(await count('campaign_targets', 'owner_user_id IS NULL')).toBe(3);
    expect(await count('campaign_targets', "company_name = 'Zeta Bank'")).toBe(0);
    expect(await count('prospects')).toBe(1); // still just Beta Corp
    expect(await count('prospect_contacts')).toBe(0);
    const log = (await run('SELECT * FROM campaign_imports')).rows[0];
    expect(Number(log.targets_created)).toBe(3);
    expect(Number(log.prospects_created)).toBe(0);
  });

  it('a repeat import of the same file adds nothing', async () => {
    const r = await importRows(SHOEB, 1, [
      ['Acme Ltd', 'Asha Rao', 'CTO', 'asha@acme.test'],
      ['Acme Ltd', 'Ben Roy', 'VP Eng', 'ben@acme.test'],
    ]);
    expect(r.targetsCreated).toBe(0);
    expect(r.plan.companies[0].contacts.map((c) => c.reason)).toEqual(Array(2).fill('Already a target in this campaign'));
    expect(await count('campaign_targets', 'campaign_id = 1')).toBe(3);
  });

  it('the same person in another campaign is a separate target', async () => {
    const r = await importRows(ADMIN, 2, [['Acme Ltd', 'Asha Rao', 'CTO', 'asha@acme.test']]);
    expect(r.targetsCreated).toBe(1);
  });

  it('needs edit rights on a live campaign', async () => {
    await expect(lib.assertCanImport(OTHER, 1)).rejects.toMatchObject({ status: 403 });
    await expect(lib.assertCanImport(SALES, 1)).rejects.toMatchObject({ status: 403 });
    await expect(lib.assertCanImport(TA, 1)).rejects.toMatchObject({ status: 404 });
    await expect(lib.assertCanImport(GAURI, 1)).resolves.toBeTruthy(); // head edits any team campaign
    await expect(lib.assertCanImport(SHOEB, 1)).resolves.toBeTruthy(); // owner
    await run("UPDATE campaigns SET deactivated_at = '2026-12-01' WHERE id = 2");
    await expect(lib.assertCanImport(ADMIN, 2)).rejects.toMatchObject({ status: 409 });
    await run('UPDATE campaigns SET deactivated_at = NULL WHERE id = 2');
  });
});

describe('M72 who sees which targets', () => {
  it('unowned targets are the head’s to hand out; a member sees none until given some', async () => {
    expect((await lib.listTargets(SHOEB, 1)).length).toBe(0);
    expect((await lib.listTargets(GAURI, 1)).length).toBe(3);
    expect((await lib.listTargets(ADMIN, 1)).length).toBe(3);
    expect((await lib.listTargets(SALES, 1)).length).toBe(3);
    expect((await lib.listTargets(TA, 1)).length).toBe(0);
  });
});

describe('M72 bulk assign', () => {
  it('a member cannot assign; the head can, and the owner must be a leadgen account', async () => {
    const ids = (await lib.listTargets(GAURI, 1)).map((t) => t.id);
    await expect(lib.assignTargets(SHOEB, ids, 3)).rejects.toMatchObject({ status: 403 });
    await expect(lib.assignTargets(GAURI, ids, 5)).rejects.toMatchObject({ status: 403 }); // sales user is outside her team
    const r = await lib.assignTargets(GAURI, ids.slice(0, 2), 3);
    expect(r.done).toEqual(ids.slice(0, 2));
    expect((await lib.listTargets(SHOEB, 1)).map((t) => t.id).sort()).toEqual(ids.slice(0, 2).sort());
  });

  it('reports a missing id, a promoted row and a deactivated row as skipped', async () => {
    const all = (await lib.listTargets(GAURI, 1)).map((t) => t.id);
    const [a, b, c] = all;
    await run("UPDATE campaign_targets SET status = 'promoted' WHERE id = ?", [a]);
    await run("UPDATE campaign_targets SET deactivated_at = '2026-12-01' WHERE id = ?", [b]);
    const r = await lib.assignTargets(ADMIN, [a, b, c, 9999], 2);
    expect(r.done).toEqual([c]);
    expect(r.skipped.map((s) => s.reason).sort()).toEqual(['Already promoted', 'Deactivated']);
    expect(r.missing).toEqual([9999]);
    await run("UPDATE campaign_targets SET status = 'new' WHERE id = ?", [a]);
    await run('UPDATE campaign_targets SET deactivated_at = NULL WHERE id = ?', [b]);
  });
});

describe('M72 outreach', () => {
  let mine: number;
  let notMine: number;
  beforeAll(async () => {
    await run('UPDATE campaign_targets SET owner_user_id = NULL');
    const ids = (await lib.listTargets(GAURI, 1)).map((t) => t.id);
    mine = ids[0];
    notMine = ids[1];
    await lib.assignTargets(GAURI, [mine], 3);
    await lib.assignTargets(GAURI, [notMine], 4);
  });

  it('a touch counts, starts outreach and is filed against the target', async () => {
    const r = await lib.logTouch(SHOEB, mine, { type: 'whatsapp', activityDate: '2026-12-02', outcome: 'follow_up', notes: 'sent intro', nextTouchDate: '2026-12-05' });
    expect(r.target).toMatchObject({ status: 'in_outreach', touchCount: 1, lastTouchAt: '2026-12-02', nextTouchDate: '2026-12-05' });
    const act = (await run('SELECT * FROM activities WHERE target_id = ?', [mine])).rows[0];
    expect(act).toMatchObject({ type: 'whatsapp', outcome: 'follow_up' });
    expect(act.prospect_id).toBeNull();
    expect(await count('prospects')).toBe(1); // outreach never creates a prospect
  });

  it('only the owner (or a head) may log; someone else sees it as not found', async () => {
    await expect(lib.logTouch(SHOEB, notMine, { type: 'call', activityDate: '2026-12-02', outcome: null, notes: undefined, nextTouchDate: undefined })).rejects.toMatchObject({ status: 404 });
    await expect(lib.logTouch(SALES, mine, { type: 'call', activityDate: '2026-12-02', outcome: null, notes: undefined, nextTouchDate: undefined })).rejects.toMatchObject({ status: 403 });
    await expect(lib.logTouch(GAURI, notMine, { type: 'call', activityDate: '2026-12-03', outcome: 'no_answer', notes: undefined, nextTouchDate: undefined })).resolves.toBeTruthy();
  });

  it('a positive response is flagged, and survives for the funnel', async () => {
    await lib.logTouch(SHOEB, mine, { type: 'call', activityDate: '2026-12-03', outcome: 'interested', notes: undefined, nextTouchDate: undefined });
    const row = (await lib.listTargets(SHOEB, 1)).find((t) => t.id === mine)!;
    expect(row).toMatchObject({ touchCount: 2, hasPositive: true, nextTouchDate: null });
  });

  it('parking needs a reason, a touch reopens it, and a promoted target is frozen', async () => {
    await expect(lib.setTargetStatus(SHOEB, mine, { status: 'parked', parkedReason: undefined })).rejects.toThrow(/why/i);
    const parked = await lib.setTargetStatus(SHOEB, mine, { status: 'parked', parkedReason: 'asked to call in Q2' });
    expect(parked).toMatchObject({ status: 'parked', parkedReason: 'asked to call in Q2' });
    const reopened = await lib.logTouch(SHOEB, mine, { type: 'email', activityDate: '2026-12-04', outcome: null, notes: undefined, nextTouchDate: undefined });
    expect(reopened.target).toMatchObject({ status: 'in_outreach', parkedReason: null });
    await run("UPDATE campaign_targets SET status = 'promoted' WHERE id = ?", [mine]);
    await expect(lib.logTouch(SHOEB, mine, { type: 'call', activityDate: '2026-12-04', outcome: null, notes: undefined, nextTouchDate: undefined })).rejects.toMatchObject({ status: 409 });
    await expect(lib.setTargetStatus(SHOEB, mine, { status: 'in_outreach', parkedReason: undefined })).rejects.toThrow(/frozen/);
  });

  it('refuses work on a deactivated target or campaign', async () => {
    await run('UPDATE campaign_targets SET deactivated_at = ? WHERE id = ?', ['2026-12-05', notMine]);
    await expect(lib.logTouch(GAURI, notMine, { type: 'call', activityDate: '2026-12-05', outcome: null, notes: undefined, nextTouchDate: undefined })).rejects.toMatchObject({ status: 409 });
    await run('UPDATE campaign_targets SET deactivated_at = NULL WHERE id = ?', [notMine]);
    await run("UPDATE campaigns SET deactivated_at = '2026-12-05' WHERE id = 1");
    await expect(lib.logTouch(GAURI, notMine, { type: 'call', activityDate: '2026-12-05', outcome: null, notes: undefined, nextTouchDate: undefined })).rejects.toMatchObject({ status: 409 });
    await run('UPDATE campaigns SET deactivated_at = NULL WHERE id = 1');
  });
});

describe('M72 funnel', () => {
  it('counts live targets, who was reached, who answered positively and who was promoted', async () => {
    const f = (await lib.funnelByCampaign([1, 2])).get(1)!;
    expect(f.targets).toBe(3);
    expect(f.reached).toBe(2); // mine (4 touches counted) and notMine
    expect(f.positive).toBe(1);
    expect(f.promoted).toBe(1);
    expect(f.leads).toBe(0);
  });

  it('leaves deactivated targets out of every figure', async () => {
    const ids = (await lib.listTargets(ADMIN, 1)).map((t) => t.id);
    await run('UPDATE campaign_targets SET deactivated_at = ? WHERE id = ?', ['2026-12-06', ids[0]]);
    const f = (await lib.funnelByCampaign([1])).get(1)!;
    expect(f.targets).toBe(2);
    await run('UPDATE campaign_targets SET deactivated_at = NULL WHERE id = ?', [ids[0]]);
  });

  it('hides deactivated targets from the list unless asked', async () => {
    const ids = (await lib.listTargets(ADMIN, 1)).map((t) => t.id);
    await run('UPDATE campaign_targets SET deactivated_at = ? WHERE id = ?', ['2026-12-06', ids[0]]);
    expect((await lib.listTargets(ADMIN, 1)).length).toBe(2);
    expect((await lib.listTargets(ADMIN, 1, { includeDeactivated: true })).length).toBe(3);
  });
});

describe('M73 promotion to prospect', () => {
  const P = { introKind: 'virtual_call' as const, introDate: '2099-01-10', notes: 'Teams link sent', attachProspectId: null, confirmNew: false };
  let nina: number;
  let omar: number;
  let cara: number;

  const positive = (v: Viewer, id: number) =>
    lib.logTouch(v, id, { type: 'email', activityDate: '2026-12-03', outcome: 'interested', notes: undefined, nextTouchDate: undefined });

  beforeAll(async () => {
    await run("INSERT INTO campaigns (id, name, owner_user_id, status) VALUES (3, 'Promote', 3, 'active')");
    await importRows(SHOEB, 3, [
      ['Newco Pvt Ltd', 'Nina Das', 'CTO', 'nina@newco.test'],
      ['Newco Pvt Ltd', 'Omar Ali', 'CIO', 'omar@newco.test'],
      ['Beta Corp', 'Cara Shah', 'Head of IT', 'cara@beta.test'],
    ]);
    const all = await lib.listTargets(GAURI, 3);
    const by = (n: string) => all.find((t) => t.contactName === n)!.id;
    [nina, omar, cara] = [by('Nina Das'), by('Omar Ali'), by('Cara Shah')];
    await lib.assignTargets(GAURI, [nina, omar], 3);
    await lib.assignTargets(GAURI, [cara], 3);
  });

  it('refuses a target nobody has heard back from', async () => {
    await lib.logTouch(SHOEB, nina, { type: 'call', activityDate: '2026-12-02', outcome: 'no_answer', notes: undefined, nextTouchDate: undefined });
    await expect(lib.promoteTarget(SHOEB, nina, P)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/positive response/) });
    expect(await count('prospects', "company_name LIKE 'Newco%'")).toBe(0);
  });

  it('only the owner may promote', async () => {
    await positive(SHOEB, nina);
    await expect(lib.promoteTarget(OTHER, nina, P)).rejects.toMatchObject({ status: 404 });
    await expect(lib.promoteTarget(SALES, nina, P)).rejects.toMatchObject({ status: 403 });
  });

  it('creates a warm prospect with the person as primary contact and re-files the outreach', async () => {
    const before = await count('prospects');
    const r = await lib.promoteTarget(SHOEB, nina, P);
    expect(await count('prospects')).toBe(before + 1);
    const pr = (await run('SELECT * FROM prospects WHERE id = ?', [r.prospectId])).rows[0];
    expect(pr).toMatchObject({ company_name: 'Newco Pvt Ltd', stage: 'meeting_set', temperature: 'warm', source: 'campaign' });
    expect(Number(pr.campaign_id)).toBe(3);
    expect(Number(pr.owner_user_id)).toBe(3);
    const contacts = (await run('SELECT * FROM prospect_contacts WHERE prospect_id = ?', [r.prospectId])).rows;
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ name: 'Nina Das', email: 'nina@newco.test', designation: 'CTO' });
    expect(Number(contacts[0].is_primary)).toBe(1);

    // Both earlier touches now sit on the prospect and still carry the target id.
    const acts = (await run('SELECT * FROM activities WHERE target_id = ? ORDER BY id', [nina])).rows;
    expect(acts).toHaveLength(3); // no answer, interested, and the intro
    expect(acts.every((a) => Number(a.prospect_id) === r.prospectId && Number(a.contact_id) === Number(contacts[0].id))).toBe(true);
    const intro = acts[2];
    expect(intro).toMatchObject({ type: 'meeting', outcome: 'meeting_booked', next_follow_up: '2099-01-10' });
    expect(String(intro.notes)).toContain('Virtual call');

    const target = (await run('SELECT * FROM campaign_targets WHERE id = ?', [nina])).rows[0];
    expect(target).toMatchObject({ status: 'promoted' });
    expect(Number(target.promoted_prospect_id)).toBe(r.prospectId);
    const audit = (await run("SELECT * FROM leadgen_audit_log WHERE action = 'promote' AND entity_id = ?", [nina])).rows[0];
    expect(audit).toMatchObject({ entity: 'target', entity_label: 'Nina Das · Newco Pvt Ltd' });
    expect(Number(audit.actor_user_id)).toBe(3);
  });

  it('cannot be promoted twice', async () => {
    await expect(lib.promoteTarget(SHOEB, nina, P)).rejects.toMatchObject({ status: 409 });
  });

  it('a second person at the same company warns, then joins the prospect without a new one', async () => {
    await positive(SHOEB, omar);
    const before = await count('prospects');
    const err = await lib.promoteTarget(SHOEB, omar, P).catch((e) => e);
    expect(err).toMatchObject({ status: 409, message: 'A company with a similar name already exists' });
    const hit = (err.extra.duplicates as { kind: string; id: number }[]).find((d) => d.kind === 'prospect')!;
    expect(await count('prospects')).toBe(before);

    const r = await lib.promoteTarget(SHOEB, omar, { ...P, attachProspectId: hit.id });
    expect(r.attachedToExisting).toBe(true);
    expect(r.prospectId).toBe(hit.id);
    expect(await count('prospects')).toBe(before);
    const contacts = (await run('SELECT name, is_primary FROM prospect_contacts WHERE prospect_id = ? ORDER BY id', [hit.id])).rows;
    expect(contacts.map((c) => [c.name, Number(c.is_primary)])).toEqual([['Nina Das', 1], ['Omar Ali', 0]]);
  });

  it('joining someone else’s prospect needs edit rights on it', async () => {
    await positive(SHOEB, cara);
    // Beta Corp (id 1) is unowned: a member cannot edit it, the head can.
    await expect(lib.promoteTarget(SHOEB, cara, { ...P, attachProspectId: 1 })).rejects.toMatchObject({ status: 403 });
    const r = await lib.promoteTarget(GAURI, cara, { ...P, attachProspectId: 1 });
    expect(r.prospectId).toBe(1);
    expect(Number((await run('SELECT campaign_id FROM prospects WHERE id = 1')).rows[0].campaign_id)).toBe(3); // adopted: it had none
  });

  it('refuses to join a deactivated prospect; confirmNew skips the warning', async () => {
    await run('UPDATE campaign_targets SET status = \'in_outreach\', promoted_prospect_id = NULL WHERE id = ?', [omar]);
    await run('UPDATE prospects SET deactivated_at = ? WHERE id = 1', ['2026-12-05']);
    await expect(lib.promoteTarget(SHOEB, omar, { ...P, attachProspectId: 1 })).rejects.toMatchObject({ status: 409 });
    const before = await count('prospects');
    const r = await lib.promoteTarget(SHOEB, omar, { ...P, confirmNew: true });
    expect(r.attachedToExisting).toBe(false);
    expect(await count('prospects')).toBe(before + 1);
    await run('UPDATE prospects SET deactivated_at = NULL WHERE id = 1');
  });

  it('funnel shows the promotions and keeps their positive responses', async () => {
    const f = (await lib.funnelByCampaign([3])).get(3)!;
    expect(f).toMatchObject({ targets: 3, reached: 3, positive: 3, promoted: 3 });
  });
});

describe('autoMapHeaders still reads an Apollo export', () => {
  it('maps the usual Apollo column names', () => {
    const m = autoMapHeaders(['Company Name', 'First Name', 'Title', 'Email']);
    expect(Object.values(m)).toContain('companyName');
  });
});
