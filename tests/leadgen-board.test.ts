import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient, type Client } from '@libsql/client';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DDL } from '@/lib/ddl';
import type { Viewer } from '@/lib/session';

/**
 * M74 against a scratch libSQL file: qualification is saved piecemeal, the
 * move to the board is refused until the product owner's checklist is
 * complete, and once moved the opportunity carries everything and has no TA.
 */

const viewer = (role: string, uid: number, isTeamLead = false) => ({ role, uid, isTeamLead, name: `u${uid}` }) as unknown as Viewer;
const ADMIN = viewer('admin', 1);
const GAURI = viewer('leadgen', 2, true);
const SHOEB = viewer('leadgen', 3);
const OTHER = viewer('leadgen', 4);
const SALES = viewer('sales', 5);

type Board = typeof import('@/lib/leadgen-board');
let board: Board;
let client: Client;
const run = (sql: string, args: (string | number | null)[] = []) => client.execute({ sql, args });
const count = async (table: string, where = '1=1') => Number((await run(`SELECT count(*) n FROM ${table} WHERE ${where}`)).rows[0].n);

const FULL = {
  currency: 'INR' as const,
  budgetMin: null,
  budgetMax: 180000,
  experienceMin: 4,
  experienceMax: 8,
  location: 'Pune',
  jdContent: 'Java and Spring developers for a payments platform',
  requiredCount: 3,
  workingHours: '10:00-19:00 IST',
  workingDays: 'Mon-Fri',
  workMode: 'hybrid' as const,
  durationMonths: 12,
};

const newLead = async (owner: number | null, status = 'open') => {
  const r = await run(
    `INSERT INTO leads (prospect_id, company_name, title, summary, bant_budget, bant_need, status, lead_owner_user_id)
     VALUES (1, 'Acme Ltd', 'Java team', 'Wants a payments squad', 1, 1, ?, ?) RETURNING id`,
    [status, owner],
  );
  return Number(r.rows[0].id);
};

beforeAll(async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'leadgen-board-'));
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
  await run("INSERT INTO prospects (id, company_name, owner_user_id) VALUES (1, 'Acme Ltd', 3)");
  board = await import('@/lib/leadgen-board');
});

afterAll(() => {
  delete (globalThis as { __db?: unknown }).__db;
});

describe('M74 qualification and the move to the board', () => {
  it('saves a half-filled checklist and reports what is missing', async () => {
    const id = await newLead(3);
    const r = await board.saveQualification(SHOEB, id, { ...FULL, budgetMax: null, jdContent: null, durationMonths: null });
    expect(r.gaps).toEqual(['Tentative budget', 'Job description', 'Duration']);
  });

  it('refuses the move until complete, naming each gap, and creates nothing', async () => {
    const id = await newLead(3);
    await board.saveQualification(SHOEB, id, { ...FULL, location: null, workMode: null });
    const err = await board.moveLeadToBoard(SHOEB, id).catch((e) => e);
    expect(err).toMatchObject({ status: 422, extra: { gaps: ['Location', 'Onsite / hybrid / remote'] } });
    expect(await count('opportunities')).toBe(0);
    expect(String((await run('SELECT status FROM leads WHERE id = ?', [id])).rows[0].status)).toBe('open');
  });

  it('moves a complete lead: every field carried over, no TA, lead closed out, audited', async () => {
    const id = await newLead(3);
    await board.saveQualification(SHOEB, id, FULL);
    const opp = await board.moveLeadToBoard(SHOEB, id);

    expect(opp).toMatchObject({
      stage: 'requirement',
      title: 'Java team',
      companyName: 'Acme Ltd',
      location: 'Pune',
      workMode: 'hybrid',
      requiredCount: 3,
      experienceMin: 4,
      experienceMax: 8,
      budgetMax: 180000,
      budgetMin: null,
      currency: 'INR',
      workingDays: 'Mon-Fri',
      workingHours: '10:00-19:00 IST',
      durationMonths: 12,
      leadId: id,
      prospectId: 1,
      leadOwnerUserId: 3,
    });
    expect(opp.jdContent).toContain('Spring');
    expect(opp.shareToken).toBeTruthy();

    // Nobody is assigned: Admin picks the TA from the board.
    expect(await count('opportunity_assignees')).toBe(0);
    expect(String((await run('SELECT status FROM leads WHERE id = ?', [id])).rows[0].status)).toBe('requirement_raised');

    const hist = (await run('SELECT * FROM opportunity_stage_history WHERE opportunity_id = ?', [opp.id])).rows[0];
    expect(String(hist.note)).toContain(`Moved from lead #${id}`);
    expect(String(hist.note)).toContain('Wants a payments squad');
    expect(String(hist.note)).toContain('Budget, Need');

    const audit = (await run("SELECT * FROM leadgen_audit_log WHERE action = 'move_to_board' AND entity_id = ?", [id])).rows[0];
    expect(audit).toMatchObject({ entity: 'lead' });
    expect(JSON.parse(String(audit.detail))).toEqual({ opportunityId: opp.id });
  });

  it('cannot be moved twice, and an edit after the move is refused', async () => {
    const id = Number((await run("SELECT id FROM leads WHERE status = 'requirement_raised'")).rows[0].id);
    await expect(board.moveLeadToBoard(SHOEB, id)).rejects.toMatchObject({ status: 409 });
    await expect(board.saveQualification(SHOEB, id, FULL)).rejects.toMatchObject({ status: 409 });
  });

  it('is for the owner, the head or Admin; not Sales, not another member', async () => {
    const id = await newLead(3);
    await board.saveQualification(SHOEB, id, FULL);
    await expect(board.moveLeadToBoard(OTHER, id)).rejects.toMatchObject({ status: 404 });
    await expect(board.moveLeadToBoard(SALES, id)).rejects.toMatchObject({ status: 404 }); // sales cannot even read an unhanded lead
    const before = await count('opportunities');
    await expect(board.moveLeadToBoard(GAURI, id)).resolves.toBeTruthy(); // head
    expect(await count('opportunities')).toBe(before + 1);
  });

  it('a deactivated lead does not move', async () => {
    const id = await newLead(3);
    await board.saveQualification(SHOEB, id, FULL);
    await run("UPDATE leads SET deactivated_at = '2026-12-05' WHERE id = ?", [id]);
    await expect(board.moveLeadToBoard(SHOEB, id)).rejects.toMatchObject({ status: 409 });
    await expect(board.saveQualification(SHOEB, id, FULL)).rejects.toMatchObject({ status: 409 });
  });

  it('a lead already with Sales is Admin’s to move; Leadgen has handed it over', async () => {
    const id = await newLead(3, 'handed_off');
    await run("UPDATE leads SET handed_off_at = '2026-12-01' WHERE id = ?", [id]);
    await board.saveQualification(ADMIN, id, FULL);
    await expect(board.moveLeadToBoard(SHOEB, id)).rejects.toMatchObject({ status: 403 });
    await expect(board.moveLeadToBoard(ADMIN, id)).resolves.toBeTruthy();
    expect(String((await run('SELECT status FROM leads WHERE id = ?', [id])).rows[0].status)).toBe('requirement_raised');
  });

  it('a lead that is closed lost does not move', async () => {
    const id = await newLead(3, 'closed_lost');
    await expect(board.moveLeadToBoard(ADMIN, id)).rejects.toMatchObject({ status: 409 });
  });
});
