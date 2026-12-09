# Campaigns & Outreach

`FSD-14 · CMP`

Lead Generation groups its outreach into campaigns, logs every call, email, LinkedIn touch, event and meeting against the prospect it was with, and sees what each campaign produced.

| Field | Value |
|---|---|
| Module code | CMP |
| Module version | v1.2 (built; v1.1 live) |
| Doc revision | Rev 1.2 |
| Status | `Live` — v1.2 is built and awaits release |
| Plan module | M66 M69 M71 M72 M73 M75 |
| Appears as | Campaigns · the Activity panel on a prospect and a lead · Follow-ups due on My Leads and Prospects |
| Screens | /campaigns · /campaigns/[id] · activity log on /prospects/[id] and /lead-records/[id] |
| Decisions | KTD2 (one activity table, meetings included), KTD3 (results computed on read) |
| Gaps closed | G-LED-02 G-LED-03 G-LED-07 |
| Owner | Product Owner |

## 1. Purpose and scope

Before this module, nothing recorded outreach: the first trace of a company was a requirement. Campaigns give outreach a name, a target segment and dates; the activity log records each touch with its outcome and the next follow-up; campaign results show what it produced.

Meetings (G-LED-04) are activities of type *meeting* and are specified in FSD-15, where they belong to the prospect and lead story.

Not in scope: importing target lists from CSV (G-LED-08), email sequences and calendar sync (G-LED-09).

## 2. Users and access

| Action | Admin | Management | Lead Gen | Sales | TA and others |
|---|---|---|---|---|---|
| See campaigns and their results | Yes | Yes | Yes, all | Yes, all | — |
| Create a campaign | Yes | — | Yes (owns it) | — | — |
| Edit a campaign | Yes | — | Owner; a head for the team's | — | — |
| Log activity on a prospect | Yes | — | On prospects they may edit (FSD-15 §2) | — | — |
| Log activity on a lead | Yes | — | On their own leads, also after handoff | On leads they hold | — |

Access is enforced in `lib/access.ts` (paths) and `lib/leadgen-rules.ts` (rows).

## 3. Deployed functionality

| ID | Requirement | Since | Status |
|---|---|---|---|
| FR-CMP-001 | **Campaign record (G-LED-03).** Name, segment (free text, e.g. "BFSI, Mumbai, 200+ staff"), channel (calls, email, LinkedIn, event, mixed), start and end dates, status (planned, active, closed), owner and notes. The end date cannot be before the start. | v1.0 | `Built` |
| FR-CMP-002 | A prospect may be linked to one campaign. Its activities may also name a campaign; it defaults to the prospect's. | v1.0 | `Built` |
| FR-CMP-003 | **Activity log (G-LED-02).** Type (call, email, LinkedIn, event, meeting, note), date, contact, outcome (no answer, not interested, interested, follow up, meeting booked, other), notes, next step and follow-up date. The follow-up cannot be before the activity. | v1.0 | `Built` |
| FR-CMP-004 | A prospect and a lead each show their timeline, newest first. An activity logged on a lead is filed against its prospect too, so the prospect's timeline stays whole. | v1.0 | `Built` |
| FR-CMP-005 | **Follow-ups due.** My Leads and Prospects list the follow-ups due today or earlier on what the viewer can see. Only the latest activity of a prospect (or of a lead, once there is one) counts: logging the follow-up clears the earlier promise. Converted and dead prospects and lost leads drop off. | v1.0 | `Built` |
| FR-CMP-006 | **Campaign results (G-LED-07).** Per campaign: prospects, reached, responded, meetings, leads, conversion. Shown on the list and on the campaign page. **Superseded in v1.2 by FR-CMP-016**; the prospect-based figures are still computed (`campaignResults()`) but no longer shown. | v1.0 | `Superseded` |
| FR-CMP-007 | The campaign page lists the campaign's prospects that the viewer may open. The figures cover the whole campaign. | v1.0 | `Built` |
| FR-CMP-008 | **Contact import (D21–D24, D28, D29).** A CSV is uploaded against a campaign, each row being one person. Columns are matched to fields automatically and corrected by hand. ~~Rows group by company into one prospect~~ **From v1.2 each row becomes a cold target (FR-CMP-012), not a prospect.** Apollo's separate First Name and Last Name columns are joined. | v1.1 | `Built` |
| FR-CMP-009 | The preview states rows read, new prospects, existing matched, contacts added, skipped and failed, and lists every row that is not being added with its reason. Nothing is written until the operator commits. | v1.1 | `Built` |
| FR-CMP-010 | An import carries defaults applied to every row — industry, a fallback location, source and owner — because no supplied list carries an industry. | v1.1 | `Built` |
| FR-CMP-011 | Each run writes an import record: file name, row count, what it created, skipped and failed, who ran it and when. The campaign page lists them. | v1.1 | `Built` |
| FR-CMP-012 | **Cold targets (M71, M72).** An import loads people into the campaign as *targets*: one row per person with company, name, designation, email, mobile, LinkedIn, location, insight and remarks, plus an owner, a status (new, in outreach, promoted, parked), a touch count and a next-touch date. A target is a person; a prospect is a company, so five people at one firm are five targets. Imports leave targets unowned; a Lead Gen head or Admin hands them out in bulk (FR-CMP-014). Nothing in an import creates or edits a prospect. | v1.2 | `Built` |
| FR-CMP-013 | **Outreach on a target.** Log a touch by call, email, LinkedIn or WhatsApp with date, outcome, notes and a next-touch date. The first touch moves a target into outreach; a touch on a parked target reopens it; a promoted target is frozen. A target can be parked with a reason. WhatsApp is also a campaign channel. | v1.2 | `Built` |
| FR-CMP-014 | **Bulk owner assignment.** A head or Admin gives selected targets to one Lead Gen member. A member sees only the targets they own (a head: the team's and unowned). Promoted, deactivated and out-of-reach rows are reported as skipped. | v1.2 | `Built` |
| FR-CMP-015 | **Promote to prospect (M73).** Allowed only after a positive response (outcome *interested* or *meeting booked*) is on file. The person records what it led to — an in-person meeting, a virtual call or a phone call — and a date. The company is matched against prospects and clients: the user joins the prospect that exists or creates a new one anyway. The person becomes a contact (primary if the prospect had none), the earlier touches are re-filed under the prospect, an introduction activity is logged with a follow-up on its date, and the action is audited. A new prospect is *meeting set*, *warm*, source *campaign*, owned by the target's owner. | v1.2 | `Built` |
| FR-CMP-016 | **Campaign funnel.** Per campaign: targets, reached, positive, promoted, leads, on board. Shown on the list and the campaign page, computed on read, deactivated targets excluded. | v1.2 | `Built` |
| FR-CMP-017 | **Deactivate, reactivate, delete (M75).** Admin and the Lead Gen head can deactivate a campaign or target, one or in bulk, with a reason; a deactivated campaign hides its targets and stops accepting imports and touches. Rows come back with *Show deactivated*. Admin alone can permanently delete, and only a row already deactivated. Deleting a campaign removes its targets and import records and detaches (does not delete) its prospects. See FSD-15 FR-LED-014 to 016 for prospects and leads. | v1.2 | `Built` |

## 4. Business rules

- **BR-CMP-01 Results are computed, never stored** (KTD3), in `campaignResults()` in `lib/leadgen-rules.ts`.
- **BR-CMP-02 Reached** = the campaign's prospects with at least one activity. **Responded** = those with an activity whose outcome is set and is not *no answer* or *not interested*. **Meetings** = meeting activities on the campaign's prospects. **Leads** = the campaign's prospects that became a lead.
- **BR-CMP-03 Conversion** = leads ÷ reached, to one decimal place. With nobody reached it shows a dash, never 0 %. Worked example (AE5): 10 prospects, 6 reached, 3 responded, 2 meetings, 1 lead → 16.7 %.
- **BR-CMP-04** A prospect belongs to the campaign through its own campaign link; an activity's campaign tag does not move a prospect into a campaign.
- **BR-CMP-05 A row is a contact, not a company.** The three reference lists held 299 rows describing 244 companies. Rows group by company name, normalised by `normaliseCompanyName` — the same key the Add Prospect form warns on — so an import cannot create a company the form would have flagged. An existing prospect receives the contacts; an existing **client** is reported and left alone rather than re-created as a prospect.
- **BR-CMP-06 Empty means empty.** `NA`, `N/A`, `-`, `nil`, `none` and `TBD` as a whole cell are stored as nothing. 79 of 299 email cells and 44 phone cells read `NA`; stored literally they would answer "yes" to every has-an-email filter for good. A company genuinely called "NA Holdings" survives.
- **BR-CMP-07 Nothing is lost from a crowded cell.** Where an email cell holds several addresses — 60 of 299 did — the first becomes the contact's and the whole cell is kept in the contact's notes.
- **BR-CMP-08 Re-importing adds only what is new.** A contact already on the prospect, matched on email and otherwise on name, is skipped and named; so is the same person twice in one file. A tick overrides this, mirroring the CLI importer's `--update`. An existing prospect joins this campaign only if it is in no other.
- **BR-CMP-09** Blank rows are skipped in silence — one reference file carried 918 rows for 187 real ones. Row numbers still count the header, so they match the spreadsheet.
- **BR-CMP-10 A positive response is an outcome the log already has.** *Interested* and *meeting booked* (`POSITIVE_OUTCOMES`). Promotion is refused without one, so "connection made and moving ahead" is auditable rather than a judgement call.
- **BR-CMP-11 A repeat import adds only what is new.** A person already a target in this campaign, matched on email and otherwise on name within the company, is skipped, as is one already a contact of an existing prospect (unless the tick says otherwise). An existing client is reported and left alone. A new person at a company that is already a prospect *is* loaded, and joins that prospect on promotion.
- **BR-CMP-12 Deactivation is a read-only state, not a deletion.** Lists, counts, follow-ups and pickers leave deactivated rows out; every write path refuses them; duplicate matching still sees them so a deactivated company is not silently re-created.
- **BR-CMP-13 Bulk never fails as a whole.** Each row either happens or comes back in `skipped` with its reason; `missing` covers ids that do not exist or are outside the viewer's reach. A dry run returns the same answer without writing, and the confirmation dialog shows it first.

## 5. Data

| Table | Holds |
|---|---|
| `campaigns` | name, segment, channel, start and end dates, status, owner, notes, created by |
| `activities` | prospect, lead, campaign, contact, type, date, outcome, notes, next follow-up, attendees, next step, by user |
| `campaign_imports` | campaign, file name, row count, prospects created and matched, contacts created, rows skipped and failed, by user, when |

`prospect_contacts` gains `notes`, which holds a row's remarks and the raw email cell when it held more than one address. Everything else is new tables; nothing existing changes.

**v1.2 (M71)** adds, all additive and nullable or defaulted so the previous image still runs against the new schema:

| Table | Change |
|---|---|
| `campaign_targets` (new) | campaign, company, contact name, designation, email, mobile, LinkedIn, location, insight, remarks, owner, status, touch count, last touch, next touch date, parked reason, promoted prospect and time, deactivation fields, created by |
| `leadgen_audit_log` (new) | actor, action (promote, move to board, deactivate, reactivate, delete), entity, entity id, a name snapshot, reason, detail JSON. Append-only; written in the same transaction as the change |
| `activities` | `target_id` — a touch on a cold target, kept after promotion |
| `campaigns`, `prospects`, `leads`, `campaign_targets` | `deactivated_at`, `deactivated_by_user_id`, `deactivated_reason` |
| `campaign_imports` | `targets_created` |

`prospect_contacts.notes` was also added to the base DDL: it existed only as a migration, so a database created fresh never had it.

## 6. Interfaces

| Route | Who | Does |
|---|---|---|
| `GET/POST /api/leadgen/campaigns` | Read: Lead Gen, Sales, Admin, Management. Write: Lead Gen, Admin | List with results; create |
| `GET/PUT /api/leadgen/campaigns/[id]` | as above; edit per §2 | One campaign with results and prospects; edit |
| `GET /api/leadgen/activities` | Lead Gen, Sales, Admin, Management | Follow-ups due for the viewer |
| `POST /api/leadgen/activities` | Lead Gen, Sales (on held leads), Admin | Log an activity |
| `POST /api/leadgen/campaigns/[id]/import` | Lead Gen, Admin | Preview a CSV, or commit it. One route, taking `commit`, as the CLI importers take `--commit`: what is written is produced by the code that produced the preview |
| `GET /api/leadgen/campaigns/[id]/import` | Read as above | This campaign's import history |
| `GET /api/leadgen/campaigns/[id]/targets` | Lead Gen (own; head: team), Sales, Admin, Management | The campaign's targets, filterable |
| `GET/PUT /api/leadgen/targets/[id]` | Lead Gen, Admin | A target's touches; park or reopen it |
| `POST /api/leadgen/targets/[id]/touch` | Lead Gen (owner or head), Admin | Log a touch |
| `POST /api/leadgen/targets/[id]/promote` | Lead Gen (owner or head), Admin | Promote; 409 with `duplicates` asks for `attachProspectId` or `confirmNew` |
| `POST /api/leadgen/targets/assign` | Lead Gen head, Admin | Give targets to an owner |
| `POST /api/leadgen/bulk/{campaign\|prospect\|lead\|target}/status` | Lead Gen head, Admin (within scope) | Deactivate or reactivate; `dryRun` previews |
| `POST /api/leadgen/bulk/{…}/delete` | Admin only — refused by `lib/access.ts` for every other role, and again in the handler | Permanently delete deactivated rows; `dryRun` previews |

Mock data: `npm run db:seed-leadgen` (additive, after `npm run db:migrate`).

## 7. Version history

| Version | Plan module | Change |
|---|---|---|
| v1.0 | M66 | First build. |
| v1.1 | M69 | Contact import: upload, column mapping, preview, commit, and the import log. |
| v1.2 | M71 M72 M73 M75 | Cold targets between the import and the prospect; outreach by call, email, LinkedIn and WhatsApp; promotion on a positive response; the cold-to-board funnel; deactivate, reactivate and Admin delete. |

## 8. Known limitations

- Activities cannot be edited or deleted once logged; a correction is a new note.
- There is no per-campaign date filter on results; they cover all time.
- **The importer reads CSV only** (D21). No XLSX parser is added; Excel's Save As → CSV is the path in.
- **An import can be undone only by deactivating and deleting its targets**, in bulk, as Admin. The import record says how many it added; it does not list them.
- Prospects created by M66 and M69 imports before v1.2 stay as prospects; only new imports create targets.
- Targets are parked by hand. There is no automatic no-response rule.
- An email sequence or reminder is not sent: a next-touch date is shown, in red once due, but does not appear in the follow-ups panel until the target is a prospect.

## Revision history

| Rev | Date | Module ver. | Change |
|---|---|---|---|
| 1.0 | 22 Oct 2026 | v1.0 | First issue, written against branch `feat/m66-leadgen`. |
| 1.1 | 20 Nov 2026 | v1.1 (built) | M69: FR-CMP-008 to 011 and BR-CMP-05 to 09, the contact import. Status moved to Live — M66 shipped on 19 Nov 2026. Moved into `docs/fsd/` from `docs/plans/mxxwork/`. |
| 1.2 | 3 Dec 2026 | v1.2 (built) | M71, M72, M73, M75: FR-CMP-012 to 017 and BR-CMP-10 to 13. FR-CMP-006 superseded and FR-CMP-008 amended: an import now loads cold targets. |
