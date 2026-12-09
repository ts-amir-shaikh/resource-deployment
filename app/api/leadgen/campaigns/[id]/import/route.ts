import { parse } from 'csv-parse/sync';
import { eq, sql } from 'drizzle-orm';
import { db } from '@/lib/db';
import { campaignImports, campaignTargets, clients, prospectContacts, prospects, users } from '@/lib/schema';
import { handle, ok, fail, parseId } from '@/lib/api';
import { getViewer } from '@/lib/session';
import { assertCanImport, commitTargetImport } from '@/lib/leadgen-targets';
import { leadgen } from '@/lib/leadgen-api';
import {
  autoMapHeaders,
  parseRows,
  planImport,
  type ImportField,
  type ExistingContact,
} from '@/lib/leadgen-import';
import type { CompanyRecord } from '@/lib/leadgen-rules';

export const dynamic = 'force-dynamic';

type Ctx = { params: { id: string } };

/** 5 MB. The largest reference list is 36 KB; this is room, not a target. */
const MAX_BYTES = 5 * 1024 * 1024;

type Defaults = {
  source?: string | null;
  industry?: string | null;
  location?: string | null;
  ownerUserId?: number | null;
};

/**
 * M71/M72: an import now loads COLD TARGETS into the campaign, not prospects.
 * A target becomes a prospect only when someone gets a positive response and
 * promotes it. Companies that already exist as prospects are matched so the
 * preview can say so, but nothing here creates or edits a prospect.
 */

/**
 * M69 — load a campaign's contact list (D21–D24, D28, D29).
 *
 * One route rather than separate preview and commit paths, so the plan that
 * is written is produced by exactly the code that produced the plan shown —
 * the same reason the CLI importers take `--commit` rather than having a
 * second entry point. The browser keeps the file and posts it again to
 * commit; the plan is recomputed, so anything that changed in between is
 * seen rather than assumed.
 */
export async function POST(req: Request, { params }: Ctx) {
  return handle(async () => {
    const id = parseId(params.id);
    if (!id) return fail('Invalid campaign id', 400);

    const viewer = await getViewer();
    return leadgen(async () => {
      await assertCanImport(viewer, id);

      const form = await req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) return fail('Attach a CSV file', 422);
      if (file.size === 0) return fail('That file is empty', 422);
      if (file.size > MAX_BYTES) return fail('That file is larger than 5 MB', 413);

      const commit = form.get('commit') === 'true';
      const updateExisting = form.get('updateExisting') === 'true';
      const defaults: Defaults = JSON.parse(String(form.get('defaults') ?? '{}'));
      const sentMapping = form.get('mapping');

      let rows: string[][];
      try {
        rows = parse(await file.text(), {
          // Blank rows are kept here and dropped by parseRows, so a row's number
          // still matches the line the operator sees in their spreadsheet.
          skip_empty_lines: false,
          trim: true,
          bom: true,
          // The reference lists are ragged. A short row is a row with empty
          // cells, not a file to refuse.
          relax_column_count: true,
        }) as string[][];
      } catch (err) {
        return fail(`That file could not be read as CSV: ${err instanceof Error ? err.message : 'unknown error'}`, 422);
      }

      if (rows.length < 2) return fail('That file has a header row but no data rows', 422);

      const headers = rows[0].map((h) => (h ?? '').trim());
      const mapping: Record<number, ImportField> = sentMapping
        ? (JSON.parse(String(sentMapping)) as Record<number, ImportField>)
        : autoMapHeaders(headers);

      const parsed = parseRows(rows.slice(1), mapping);

      const [existingProspects, existingClients, contactRows, existingTargets] = await Promise.all([
        db.select({ id: prospects.id, name: prospects.companyName }).from(prospects).all(),
        db.select({ id: clients.id, name: clients.companyName }).from(clients).all(),
        db
          .select({ prospectId: prospectContacts.prospectId, name: prospectContacts.name, email: prospectContacts.email })
          .from(prospectContacts)
          .all(),
        db
          .select({
            companyName: campaignTargets.companyName,
            name: campaignTargets.contactName,
            email: campaignTargets.email,
          })
          .from(campaignTargets)
          .where(eq(campaignTargets.campaignId, id))
          .all(),
      ]);

      const plan = planImport(
        parsed,
        {
          prospects: existingProspects.map((p): CompanyRecord => ({ kind: 'prospect', id: p.id, name: p.name })),
          clients: existingClients.map((c): CompanyRecord => ({ kind: 'client', id: c.id, name: c.name })),
          contacts: contactRows as ExistingContact[],
          targets: existingTargets,
        },
        { updateExisting },
      );

      if (!commit) {
        return ok({ headers, mapping, plan, committed: false });
      }

      const written = await commitTargetImport(viewer, id, plan, {
        fileName: file.name || 'upload.csv',
        defaultOwnerUserId: defaults.ownerUserId ?? null,
        defaultLocation: defaults.location ?? null,
      });

      return ok({ headers, mapping, plan, committed: true, ...written });
    });
  });
}

/** D24: what has been loaded into this campaign, newest first. */
export async function GET(_req: Request, { params }: Ctx) {
  return handle(async () => {
    const id = parseId(params.id);
    if (!id) return fail('Invalid campaign id', 400);
    await getViewer();

    const rows = await db
      .select({
        id: campaignImports.id,
        fileName: campaignImports.fileName,
        rowCount: campaignImports.rowCount,
        prospectsCreated: campaignImports.prospectsCreated,
        prospectsMatched: campaignImports.prospectsMatched,
        contactsCreated: campaignImports.contactsCreated,
        targetsCreated: campaignImports.targetsCreated,
        rowsSkipped: campaignImports.rowsSkipped,
        rowsFailed: campaignImports.rowsFailed,
        byName: users.name,
        createdAt: campaignImports.createdAt,
      })
      .from(campaignImports)
      .leftJoin(users, eq(campaignImports.byUserId, users.id))
      .where(eq(campaignImports.campaignId, id))
      .orderBy(sql`${campaignImports.id} desc`)
      .all();

    return ok(rows);
  });
}
