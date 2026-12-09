/**
 * Applies the schema DDL, then any incremental column migrations that a
 * table created before that column existed still needs. Idempotent — safe
 * to run against a fresh Turso database, an existing one, or repeatedly.
 *
 *   npm run db:migrate
 *
 * Reads TURSO_DATABASE_URL / TURSO_AUTH_TOKEN when set, otherwise targets the
 * local file used in development.
 *
 * `CREATE TABLE IF NOT EXISTS` in ddl.ts only helps a table that doesn't
 * exist yet — it does nothing for a table that already exists without a
 * newly-added column (cleaning data with scripts/clean.ts empties tables, it
 * does not drop them). Each entry below adds one such column when missing.
 */
import { createClient, type Client } from '@libsql/client';
import { DDL } from '../lib/ddl';
import { DEFAULT_REVIEW_CRITERIA, skillNamesFromResources } from '../lib/review-rules';

// `|| ''` before `.trim()` treats an env var that's set-but-blank the same
// as unset — `??` alone doesn't, and libSQL rejects '' with an opaque error.
const url = (process.env.TURSO_DATABASE_URL || '').trim() || 'file:./data/deployment.db';
const authToken = process.env.TURSO_AUTH_TOKEN || undefined;

type ColumnMigration = {
  table: string;
  column: string;
  ddl: string;
};

const COLUMN_MIGRATIONS: ColumnMigration[] = [
  {
    table: 'deployments',
    column: 'agreement_id',
    ddl: 'ALTER TABLE deployments ADD COLUMN agreement_id INTEGER REFERENCES agreements(id)',
  },
  {
    table: 'opportunities',
    column: 'hiring_budget_min',
    ddl: 'ALTER TABLE opportunities ADD COLUMN hiring_budget_min REAL',
  },
  {
    table: 'opportunities',
    column: 'hiring_budget_max',
    ddl: 'ALTER TABLE opportunities ADD COLUMN hiring_budget_max REAL',
  },
  // Phase 4 — multi-currency. Existing rows are all rupee-denominated, so the
  // default backfills them correctly and no data migration is needed.
  {
    table: 'deployments',
    column: 'currency',
    ddl: "ALTER TABLE deployments ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR'",
  },
  {
    table: 'agreements',
    column: 'currency',
    ddl: "ALTER TABLE agreements ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR'",
  },
  {
    table: 'invoices',
    column: 'currency',
    ddl: "ALTER TABLE invoices ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR'",
  },
  {
    table: 'invoices',
    column: 'fx_rate_to_inr',
    ddl: 'ALTER TABLE invoices ADD COLUMN fx_rate_to_inr REAL NOT NULL DEFAULT 1',
  },
  // Phase 5 — public job board. is_listed defaults to 0, so applying this
  // migration publishes nothing: every existing requirement stays private
  // until somebody lists it deliberately.
  {
    table: 'opportunities',
    column: 'is_listed',
    ddl: 'ALTER TABLE opportunities ADD COLUMN is_listed INTEGER NOT NULL DEFAULT 0',
  },
  {
    table: 'opportunities',
    column: 'listed_at',
    ddl: 'ALTER TABLE opportunities ADD COLUMN listed_at TEXT',
  },
  {
    table: 'opportunities',
    column: 'public_title',
    ddl: 'ALTER TABLE opportunities ADD COLUMN public_title TEXT',
  },
  {
    table: 'opportunities',
    column: 'public_company_label',
    ddl: 'ALTER TABLE opportunities ADD COLUMN public_company_label TEXT',
  },
  {
    table: 'opportunities',
    column: 'show_client_name',
    ddl: 'ALTER TABLE opportunities ADD COLUMN show_client_name INTEGER NOT NULL DEFAULT 0',
  },
  {
    table: 'referrals',
    column: 'kind',
    ddl: "ALTER TABLE referrals ADD COLUMN kind TEXT NOT NULL DEFAULT 'referral'",
  },
  // Phase 6 — pipeline value.
  {
    table: 'opportunities',
    column: 'currency',
    ddl: "ALTER TABLE opportunities ADD COLUMN currency TEXT NOT NULL DEFAULT 'INR'",
  },
  {
    table: 'opportunities',
    column: 'deal_value',
    ddl: 'ALTER TABLE opportunities ADD COLUMN deal_value REAL',
  },
  // Phase 8 — attribution, ratings and the referrer link. Every one is
  // nullable: rows written before this simply have no actor, which the
  // dashboards report as "unassigned" rather than guessing at.
  {
    table: 'users',
    column: 'is_team_lead',
    ddl: 'ALTER TABLE users ADD COLUMN is_team_lead INTEGER NOT NULL DEFAULT 0',
  },
  {
    table: 'opportunities',
    column: 'owner_user_id',
    ddl: 'ALTER TABLE opportunities ADD COLUMN owner_user_id INTEGER',
  },
  {
    table: 'opportunity_comments',
    column: 'user_id',
    ddl: 'ALTER TABLE opportunity_comments ADD COLUMN user_id INTEGER',
  },
  {
    table: 'opportunity_stage_history',
    column: 'user_id',
    ddl: 'ALTER TABLE opportunity_stage_history ADD COLUMN user_id INTEGER',
  },
  {
    table: 'opportunity_candidates',
    column: 'user_id',
    ddl: 'ALTER TABLE opportunity_candidates ADD COLUMN user_id INTEGER',
  },
  {
    table: 'opportunity_candidates',
    column: 'updated_by_user_id',
    ddl: 'ALTER TABLE opportunity_candidates ADD COLUMN updated_by_user_id INTEGER',
  },
  {
    table: 'referrals',
    column: 'decided_by_user_id',
    ddl: 'ALTER TABLE referrals ADD COLUMN decided_by_user_id INTEGER',
  },
  {
    table: 'referrals',
    column: 'referred_by_resource_id',
    ddl: 'ALTER TABLE referrals ADD COLUMN referred_by_resource_id INTEGER REFERENCES resources(id)',
  },
  // Phase 9 — the applicant loop. The triage columns default to a value that
  // means "nothing has happened yet", so every application already sitting in
  // the inbox reads correctly as un-called rather than as un-migrated.
  {
    table: 'referrals',
    column: 'contact_status',
    ddl: "ALTER TABLE referrals ADD COLUMN contact_status TEXT NOT NULL DEFAULT 'not_contacted'",
  },
  {
    table: 'referrals',
    column: 'contact_note',
    ddl: 'ALTER TABLE referrals ADD COLUMN contact_note TEXT',
  },
  {
    table: 'referrals',
    column: 'last_contacted_at',
    ddl: 'ALTER TABLE referrals ADD COLUMN last_contacted_at TEXT',
  },
  {
    table: 'referrals',
    column: 'contacted_by_user_id',
    ddl: 'ALTER TABLE referrals ADD COLUMN contacted_by_user_id INTEGER',
  },
  // Null means "has never opened the queue", which is what everyone's state
  // genuinely is the moment this ships — so every existing application counts
  // as new to them, which is the correct answer rather than a convenient one.
  {
    table: 'users',
    column: 'applications_seen_at',
    ddl: 'ALTER TABLE users ADD COLUMN applications_seen_at TEXT',
  },
  // Nullable: scores recorded before rounds existed stay profile-level.
  // Null means "never recorded a JD change", which is true of every existing
  // row — so a question set generated against one is not wrongly called stale.
  {
    table: 'opportunities',
    column: 'jd_updated_at',
    ddl: 'ALTER TABLE opportunities ADD COLUMN jd_updated_at TEXT',
  },
  // Phase 10 — the candidate record. All nullable: an existing profile simply
  // has no resume link, no last working date and no recorded author, which is
  // the truth about it rather than a gap to be filled in with a guess.
  {
    table: 'candidates',
    column: 'resume_url',
    ddl: 'ALTER TABLE candidates ADD COLUMN resume_url TEXT',
  },
  {
    table: 'candidates',
    column: 'last_working_date',
    ddl: 'ALTER TABLE candidates ADD COLUMN last_working_date TEXT',
  },
  {
    table: 'candidates',
    column: 'created_by_user_id',
    ddl: 'ALTER TABLE candidates ADD COLUMN created_by_user_id INTEGER',
  },
  // Phase 11 — cost and margin. Overhead defaults to 0, so every existing
  // deployment's margin drops by salary alone on day one, and by nothing
  // else until somebody records a figure.
  {
    table: 'deployments',
    column: 'operations_overhead',
    ddl: 'ALTER TABLE deployments ADD COLUMN operations_overhead REAL NOT NULL DEFAULT 0',
  },
  // M30-3 / M30-5 — backfilled below from created_at, the only honest
  // proxy: a mapping that has never been touched since it was created has,
  // by definition, been in its status since then.
  {
    table: 'opportunity_candidates',
    column: 'status_changed_at',
    ddl: 'ALTER TABLE opportunity_candidates ADD COLUMN status_changed_at TEXT',
  },
  {
    table: 'opportunity_candidates',
    column: 'offered_at',
    ddl: 'ALTER TABLE opportunity_candidates ADD COLUMN offered_at TEXT',
  },
  {
    table: 'opportunity_candidates',
    column: 'expected_join_date',
    ddl: 'ALTER TABLE opportunity_candidates ADD COLUMN expected_join_date TEXT',
  },
  // Phase 12 — owners and prospects. All nullable. The single owner_user_id
  // is not dropped: it is copied into opportunity_assignees below and then
  // left in place, unread, so a rollback has something to roll back to.
  {
    table: 'opportunities',
    column: 'lead_owner_user_id',
    ddl: 'ALTER TABLE opportunities ADD COLUMN lead_owner_user_id INTEGER',
  },
  {
    table: 'opportunities',
    column: 'sales_owner_user_id',
    ddl: 'ALTER TABLE opportunities ADD COLUMN sales_owner_user_id INTEGER',
  },
  {
    // No REFERENCES: the prospects table may not exist yet on an established
    // database when column migrations run. The constraint is in ddl.ts.
    table: 'opportunities',
    column: 'prospect_id',
    ddl: 'ALTER TABLE opportunities ADD COLUMN prospect_id INTEGER',
  },
  // Phase 13 — pro-rated invoice lines. Every column is nullable or defaults
  // to a value that means "nothing was pro-rated", which is the truth about
  // every invoice raised before this: they were priced at a flat monthly rate
  // with no day count behind them. working_days and billed_days stay NULL on
  // those rows rather than being backfilled with a guessed 22 — a line with no
  // recorded day count reads as a flat month, which is what it was.
  {
    table: 'invoice_resources',
    column: 'monthly_rate',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN monthly_rate REAL NOT NULL DEFAULT 0',
  },
  {
    table: 'invoice_resources',
    column: 'working_days',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN working_days REAL',
  },
  {
    table: 'invoice_resources',
    column: 'leave_days',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN leave_days REAL NOT NULL DEFAULT 0',
  },
  {
    table: 'invoice_resources',
    column: 'deployment_date',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN deployment_date TEXT',
  },
  {
    table: 'invoice_resources',
    column: 'last_working_date',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN last_working_date TEXT',
  },
  {
    table: 'invoice_resources',
    column: 'billed_days',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN billed_days REAL',
  },
  {
    table: 'invoice_resources',
    column: 'amount',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN amount REAL NOT NULL DEFAULT 0',
  },
  // M59 — leave splits in two. Both default to zero, so every line priced
  // before this reads as "no leave recorded", which is what it was. The old
  // leave_days is retired rather than dropped and its value is lifted into
  // unpaid_leave_days below: leave that came off the bill is, by definition,
  // the unpaid kind.
  {
    table: 'invoice_resources',
    column: 'paid_leave_days',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN paid_leave_days REAL NOT NULL DEFAULT 0',
  },
  {
    table: 'invoice_resources',
    column: 'unpaid_leave_days',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN unpaid_leave_days REAL NOT NULL DEFAULT 0',
  },
  {
    table: 'candidate_ratings',
    column: 'interview_id',
    // No REFERENCES clause: column migrations run before the base DDL, so
    // candidate_interviews may not exist yet on an established database.
    // Every other retro-added link column here is a bare INTEGER for the
    // same reason; the constraint is present in ddl.ts for fresh databases.
    ddl: 'ALTER TABLE candidate_ratings ADD COLUMN interview_id INTEGER',
  },
  // Accounts and sign-in. Every column is nullable or defaulted so the 11
  // existing accounts keep working unchanged: no email yet (they sign in by
  // username until Admin adds one), session version 0 (which is what a token
  // issued before this release reads as), and has_password 1 (they all have
  // one). The unique indexes live in ddl.ts, which runs after these.
  {
    table: 'users',
    column: 'email',
    ddl: 'ALTER TABLE users ADD COLUMN email TEXT',
  },
  {
    table: 'users',
    column: 'session_version',
    ddl: 'ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 0',
  },
  {
    table: 'users',
    column: 'interviewer_duty',
    ddl: 'ALTER TABLE users ADD COLUMN interviewer_duty INTEGER NOT NULL DEFAULT 0',
  },
  {
    table: 'users',
    column: 'access_until',
    ddl: 'ALTER TABLE users ADD COLUMN access_until TEXT',
  },
  {
    table: 'users',
    column: 'resource_id',
    ddl: 'ALTER TABLE users ADD COLUMN resource_id INTEGER',
  },
  {
    table: 'users',
    column: 'has_password',
    ddl: 'ALTER TABLE users ADD COLUMN has_password INTEGER NOT NULL DEFAULT 1',
  },
  {
    table: 'users',
    column: 'sessions_revoked_at',
    ddl: 'ALTER TABLE users ADD COLUMN sessions_revoked_at TEXT',
  },
  {
    table: 'users',
    column: 'last_sign_in_at',
    ddl: 'ALTER TABLE users ADD COLUMN last_sign_in_at TEXT',
  },
  // M65 — timesheets. Every default reproduces today's behaviour: v1 for
  // every project, an 8-hour day, weekly approval, and no invoice line marked
  // as timesheet-sourced. Nothing existing changes until someone sets them.
  {
    table: 'projects',
    column: 'timesheet_version',
    ddl: "ALTER TABLE projects ADD COLUMN timesheet_version TEXT NOT NULL DEFAULT 'v1'",
  },
  {
    table: 'deployments',
    column: 'timesheet_version',
    ddl: 'ALTER TABLE deployments ADD COLUMN timesheet_version TEXT',
  },
  {
    table: 'deployments',
    column: 'full_day_hours',
    ddl: 'ALTER TABLE deployments ADD COLUMN full_day_hours REAL NOT NULL DEFAULT 8',
  },
  {
    table: 'deployments',
    column: 'approval_cadence',
    ddl: "ALTER TABLE deployments ADD COLUMN approval_cadence TEXT NOT NULL DEFAULT 'weekly'",
  },
  // FSD-18 v1.1 — the fixed "No client tasks assigned" task (D17). Nullable,
  // so every existing row stays an ordinary row and nothing about billing moves.
  {
    table: 'timesheet_entries',
    column: 'task_kind',
    ddl: 'ALTER TABLE timesheet_entries ADD COLUMN task_kind TEXT',
  },
  {
    table: 'invoice_resources',
    column: 'leave_from_timesheet',
    ddl: 'ALTER TABLE invoice_resources ADD COLUMN leave_from_timesheet INTEGER NOT NULL DEFAULT 0',
  },
  // M66 — the leadgen pipeline extends the existing prospects table (R6)
  // rather than starting a second one. Every existing prospect starts at
  // stage 'new', cold. No REFERENCES on campaign_id / lead_id for the same
  // reason as prospect_id above: the target table may not exist yet here.
  {
    table: 'prospects',
    column: 'stage',
    ddl: "ALTER TABLE prospects ADD COLUMN stage TEXT NOT NULL DEFAULT 'new'",
  },
  {
    table: 'prospects',
    column: 'temperature',
    ddl: "ALTER TABLE prospects ADD COLUMN temperature TEXT NOT NULL DEFAULT 'cold'",
  },
  {
    table: 'prospects',
    column: 'owner_user_id',
    ddl: 'ALTER TABLE prospects ADD COLUMN owner_user_id INTEGER',
  },
  {
    table: 'prospects',
    column: 'source',
    ddl: 'ALTER TABLE prospects ADD COLUMN source TEXT',
  },
  {
    table: 'prospects',
    column: 'campaign_id',
    ddl: 'ALTER TABLE prospects ADD COLUMN campaign_id INTEGER',
  },
  {
    table: 'prospects',
    column: 'website',
    ddl: 'ALTER TABLE prospects ADD COLUMN website TEXT',
  },
  {
    table: 'prospects',
    column: 'industry',
    ddl: 'ALTER TABLE prospects ADD COLUMN industry TEXT',
  },
  {
    table: 'prospects',
    column: 'location',
    ddl: 'ALTER TABLE prospects ADD COLUMN location TEXT',
  },
  {
    table: 'prospects',
    column: 'dead_reason',
    ddl: 'ALTER TABLE prospects ADD COLUMN dead_reason TEXT',
  },
  {
    table: 'prospects',
    column: 'updated_at',
    ddl: 'ALTER TABLE prospects ADD COLUMN updated_at TEXT',
  },
  {
    table: 'opportunities',
    column: 'lead_id',
    ddl: 'ALTER TABLE opportunities ADD COLUMN lead_id INTEGER',
  },
  // M68 — resource exit. All nullable, and null is the meaningful value:
  // every existing resource is on the roster, which is what they are. The
  // index lives in ddl.ts, which runs after these.
  {
    table: 'resources',
    column: 'exit_date',
    ddl: 'ALTER TABLE resources ADD COLUMN exit_date TEXT',
  },
  {
    table: 'resources',
    column: 'exit_notes',
    ddl: 'ALTER TABLE resources ADD COLUMN exit_notes TEXT',
  },
  {
    table: 'resources',
    column: 'exit_recorded_by_user_id',
    ddl: 'ALTER TABLE resources ADD COLUMN exit_recorded_by_user_id INTEGER',
  },
  // M69 — remarks from an imported list, and the raw email cell when it held
  // more than one address. Null on every contact added before imports existed.
  {
    table: 'prospect_contacts',
    column: 'notes',
    ddl: 'ALTER TABLE prospect_contacts ADD COLUMN notes TEXT',
  },
  // M71 — cold targets, deactivation, lead qualification fields, board duration.
  // All additive and nullable (or defaulted), so the previous image still runs.
  {
    table: 'campaigns',
    column: 'deactivated_at',
    ddl: 'ALTER TABLE campaigns ADD COLUMN deactivated_at TEXT',
  },
  {
    table: 'campaigns',
    column: 'deactivated_by_user_id',
    ddl: 'ALTER TABLE campaigns ADD COLUMN deactivated_by_user_id INTEGER',
  },
  {
    table: 'campaigns',
    column: 'deactivated_reason',
    ddl: 'ALTER TABLE campaigns ADD COLUMN deactivated_reason TEXT',
  },
  {
    table: 'prospects',
    column: 'deactivated_at',
    ddl: 'ALTER TABLE prospects ADD COLUMN deactivated_at TEXT',
  },
  {
    table: 'prospects',
    column: 'deactivated_by_user_id',
    ddl: 'ALTER TABLE prospects ADD COLUMN deactivated_by_user_id INTEGER',
  },
  {
    table: 'prospects',
    column: 'deactivated_reason',
    ddl: 'ALTER TABLE prospects ADD COLUMN deactivated_reason TEXT',
  },
  {
    table: 'leads',
    column: 'deactivated_at',
    ddl: 'ALTER TABLE leads ADD COLUMN deactivated_at TEXT',
  },
  {
    table: 'leads',
    column: 'deactivated_by_user_id',
    ddl: 'ALTER TABLE leads ADD COLUMN deactivated_by_user_id INTEGER',
  },
  {
    table: 'leads',
    column: 'deactivated_reason',
    ddl: 'ALTER TABLE leads ADD COLUMN deactivated_reason TEXT',
  },
  {
    table: 'leads',
    column: 'currency',
    ddl: 'ALTER TABLE leads ADD COLUMN currency TEXT',
  },
  {
    table: 'leads',
    column: 'budget_min',
    ddl: 'ALTER TABLE leads ADD COLUMN budget_min REAL',
  },
  {
    table: 'leads',
    column: 'budget_max',
    ddl: 'ALTER TABLE leads ADD COLUMN budget_max REAL',
  },
  {
    table: 'leads',
    column: 'experience_min',
    ddl: 'ALTER TABLE leads ADD COLUMN experience_min INTEGER',
  },
  {
    table: 'leads',
    column: 'experience_max',
    ddl: 'ALTER TABLE leads ADD COLUMN experience_max INTEGER',
  },
  {
    table: 'leads',
    column: 'location',
    ddl: 'ALTER TABLE leads ADD COLUMN location TEXT',
  },
  {
    table: 'leads',
    column: 'jd_content',
    ddl: 'ALTER TABLE leads ADD COLUMN jd_content TEXT',
  },
  {
    table: 'leads',
    column: 'required_count',
    ddl: 'ALTER TABLE leads ADD COLUMN required_count INTEGER',
  },
  {
    table: 'leads',
    column: 'working_hours',
    ddl: 'ALTER TABLE leads ADD COLUMN working_hours TEXT',
  },
  {
    table: 'leads',
    column: 'working_days',
    ddl: 'ALTER TABLE leads ADD COLUMN working_days TEXT',
  },
  {
    table: 'leads',
    column: 'work_mode',
    ddl: 'ALTER TABLE leads ADD COLUMN work_mode TEXT',
  },
  {
    table: 'leads',
    column: 'duration_months',
    ddl: 'ALTER TABLE leads ADD COLUMN duration_months INTEGER',
  },
  {
    table: 'activities',
    column: 'target_id',
    ddl: 'ALTER TABLE activities ADD COLUMN target_id INTEGER',
  },
  {
    table: 'opportunities',
    column: 'duration_months',
    ddl: 'ALTER TABLE opportunities ADD COLUMN duration_months INTEGER',
  },
  {
    table: 'campaign_imports',
    column: 'targets_created',
    ddl: 'ALTER TABLE campaign_imports ADD COLUMN targets_created INTEGER NOT NULL DEFAULT 0',
  },
];

async function tableExists(client: Client, table: string) {
  const { rows } = await client.execute({
    sql: "select 1 from sqlite_master where type='table' and name = ?",
    args: [table],
  });
  return rows.length > 0;
}

async function hasColumn(client: Client, table: string, column: string) {
  const { rows } = await client.execute(`PRAGMA table_info(${table})`);
  return rows.some((r) => String(r.name) === column);
}

async function main() {
  const client = createClient({ url, authToken });

  // Column migrations run BEFORE the base DDL: ddl.ts's CREATE INDEX
  // statements reference these columns, so an existing table (from before
  // the column existed) must be patched first or the index creation fails
  // against it. A table that doesn't exist yet is skipped here — the DDL's
  // CREATE TABLE below already includes the column from the start.
  for (const m of COLUMN_MIGRATIONS) {
    if (!(await tableExists(client, m.table))) continue;
    if (await hasColumn(client, m.table, m.column)) {
      console.log(`  already has ${m.table}.${m.column}`);
      continue;
    }
    await client.execute(m.ddl);
    console.log(`  added ${m.table}.${m.column}`);
  }

  await client.executeMultiple(DDL);

  // Reference data, not user data: the generic rating pointers every position
  // is scored against. Seeded only when the table is empty, so it arrives with
  // the feature instead of needing a separate manual step — and re-running
  // never duplicates or resurrects a pointer someone deactivated.
  const { rows: critCount } = await client.execute('select count(*) c from rating_criteria');
  if (Number(critCount[0].c) === 0) {
    const defaults: [string, string][] = [
      ['Technical skill match', 'Depth against the mandatory skills on the JD'],
      ['Relevant experience', 'Has done this kind of work, at this kind of scale'],
      ['Communication', 'Clarity in the screening call; client-facing readiness'],
      ['Stability', 'Tenure pattern and reasons for moving'],
      ['Notice period fit', 'Availability against when the client needs someone'],
      ['Compensation fit', 'Expectation against the hiring budget'],
    ];
    for (let i = 0; i < defaults.length; i++) {
      await client.execute({
        sql: `insert into rating_criteria (label, description, scope, sort_order, active)
              values (?, ?, 'global', ?, 1)`,
        args: [defaults[i][0], defaults[i][1], i],
      });
    }
    console.log(`  seeded ${defaults.length} global rating pointers`);
  }

  // Phase 9 — lift each mapping's single feedback field into a round-1 row.
  //
  // Those three columns keep being written with the latest round, so this is a
  // copy rather than a move: nothing that reads them today changes. Guarded on
  // the mapping having no interview rows yet, so re-running never duplicates
  // and never resurrects a round somebody deleted.
  const { rows: lifted } = await client.execute(`
    insert into candidate_interviews
      (opportunity_candidate_id, round, mode, scheduled_at, held_at, outcome,
       feedback, logged_by_user_id, created_at)
    select oc.id,
           case when oc.interview_round > 0 then oc.interview_round else 1 end,
           'internal_screening',
           oc.interview_date,
           oc.interview_date,
           case
             when oc.status in ('selected', 'offered', 'joined') then 'pass'
             when oc.status = 'rejected' then 'fail'
             else null
           end,
           oc.feedback,
           oc.updated_by_user_id,
           oc.created_at
      from opportunity_candidates oc
     where (oc.feedback is not null or oc.interview_round > 0 or oc.interview_date is not null)
       and not exists (
         select 1 from candidate_interviews ci
          where ci.opportunity_candidate_id = oc.id
       )
    returning id
  `);
  if (lifted.length > 0) {
    console.log(`  lifted ${lifted.length} existing feedback record(s) into round 1`);
  }

  // M42 — every existing single owner becomes the first TA assignee. The
  // unique index makes a re-run a no-op.
  const { rowsAffected: assigned } = await client.execute(`
    insert or ignore into opportunity_assignees (opportunity_id, user_id)
    select id, owner_user_id from opportunities where owner_user_id is not null
  `);
  if (assigned > 0) console.log(`  moved ${assigned} owner(s) into opportunity_assignees`);

  // M46 — every distinct company on an opportunity with no client becomes a
  // prospect, and the opportunities are linked to it. Guarded on prospect_id
  // being null, so a re-run touches nothing and a company already converted
  // (client_id set) is left alone.
  const { rows: orphanNames } = await client.execute(`
    select distinct trim(company_name) as name from opportunities
     where client_id is null and prospect_id is null and trim(company_name) <> ''
  `);
  for (const r of orphanNames) {
    const name = String(r.name);
    const { rows: hit } = await client.execute({
      sql: 'select id from prospects where company_name = ? and converted_client_id is null',
      args: [name],
    });
    const pid = hit.length
      ? Number(hit[0].id)
      : Number(
          (await client.execute({ sql: 'insert into prospects (company_name) values (?) returning id', args: [name] })).rows[0].id,
        );
    await client.execute({
      sql: 'update opportunities set prospect_id = ? where client_id is null and prospect_id is null and trim(company_name) = ?',
      args: [pid, name],
    });
  }
  if (orphanNames.length > 0) console.log(`  linked ${orphanNames.length} prospect(s) from typed company names`);

  // M66 (KTD1) — a prospect's owner is the Leadgen member who added it, and
  // its single contact becomes the first row in prospect_contacts. Both are
  // guarded on updated_at being null: every M66 edit stamps it, so a re-run
  // never overrides an owner someone cleared or revives a contact someone
  // deleted. The old contact columns stay and are no longer written.
  const { rowsAffected: owned } = await client.execute(`
    update prospects set owner_user_id = created_by_user_id
     where owner_user_id is null and updated_at is null
       and created_by_user_id in (select id from users where role = 'leadgen')
  `);
  if (owned > 0) console.log(`  set the owner on ${owned} prospect(s) from who added them`);
  const { rowsAffected: contacts } = await client.execute(`
    insert into prospect_contacts (prospect_id, name, email, mobile, is_primary)
    select p.id,
           coalesce(nullif(trim(p.contact_name), ''), nullif(trim(p.contact_email), ''), trim(p.contact_mobile)),
           nullif(trim(p.contact_email), ''),
           nullif(trim(p.contact_mobile), ''),
           1
      from prospects p
     where p.updated_at is null
       and coalesce(nullif(trim(p.contact_name), ''), nullif(trim(p.contact_email), ''), nullif(trim(p.contact_mobile), '')) is not null
       and not exists (select 1 from prospect_contacts c where c.prospect_id = p.id)
  `);
  if (contacts > 0) console.log(`  copied ${contacts} prospect contact(s) into prospect_contacts`);

  // M67 (Q4) — the review criteria a fresh database starts with. Only when
  // the table is empty, so a criterion someone retired is never revived.
  const { rows: criteria } = await client.execute('select count(*) as n from review_criteria');
  if (Number(criteria[0]?.n ?? 0) === 0) {
    for (const [i, c] of DEFAULT_REVIEW_CRITERIA.entries()) {
      await client.execute({
        sql: 'insert into review_criteria (label, description, sort_order) values (?, ?, ?)',
        args: [c.label, c.description, i],
      });
    }
    console.log(`  added ${DEFAULT_REVIEW_CRITERIA.length} default review criteria`);
  }

  // M67 (G-RM-02) — seed the skill catalogue from the free-text skills
  // resources already carry. `insert or ignore` against the lower(name)
  // index, so a re-run adds only names that are new, and a skill someone
  // retired stays retired. Levels are not guessed: the matrix starts empty.
  const { rows: resourceSkillText } = await client.execute(
    'select primary_skill, secondary_skill, other_skills from resources',
  );
  const names = skillNamesFromResources(
    resourceSkillText.map((r) => ({
      primarySkill: r.primary_skill == null ? null : String(r.primary_skill),
      secondarySkill: r.secondary_skill == null ? null : String(r.secondary_skill),
      otherSkills: r.other_skills == null ? null : String(r.other_skills),
    })),
  );
  let skillsAdded = 0;
  for (const name of names) {
    const { rowsAffected } = await client.execute({ sql: 'insert or ignore into skills (name) values (?)', args: [name] });
    skillsAdded += rowsAffected;
  }
  if (skillsAdded > 0) console.log(`  added ${skillsAdded} skill(s) to the catalogue from resources' skills`);

  // M59 lift. Leave recorded before the split reduced the invoice, so it was
  // unpaid leave under the new meaning. Idempotent: only rows that still carry
  // the old figure with nothing in the new column are touched, so re-running
  // cannot double-count and an edited line is never overwritten.
  const { rowsAffected: leaveLifted } = await client.execute(
    'update invoice_resources set unpaid_leave_days = leave_days where leave_days > 0 and unpaid_leave_days = 0',
  );
  if (leaveLifted > 0)
    console.log(`  lifted leave_days into unpaid_leave_days on ${leaveLifted} invoice line(s)`);

  // M30-3 backfill. Idempotent: only rows with no stamp are touched.
  const { rowsAffected: stamped } = await client.execute(
    'update opportunity_candidates set status_changed_at = created_at where status_changed_at is null',
  );
  if (stamped > 0) console.log(`  stamped status_changed_at on ${stamped} mapping(s) from created_at`);

  const { rows } = await client.execute(
    "select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name",
  );
  console.log(`\nSchema applied to ${url.startsWith('file:') ? url : 'Turso'}`);
  console.log(`Tables (${rows.length}):`);
  for (const r of rows) console.log('  ', r.name);
  client.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
