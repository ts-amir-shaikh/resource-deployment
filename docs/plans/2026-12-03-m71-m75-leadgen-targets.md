# M71–M75: cold targets, promotion, board handoff, deactivate and delete

Approved by the Product Owner on 2 Dec 2026 (plan-before-build). Built on `feat/m71-m75-leadgen-targets`. Specs: FSD-14 Rev 1.2, FSD-15 Rev 1.1, FSD-02 Rev 1.2, FSD-01 Rev 2.6.

## Why

A campaign import created prospects directly, so the prospect board filled with Apollo contacts nobody had spoken to. The flow is now:

campaign (Gauri sets up; Shoeb researches and imports) → **cold targets** → outreach by call, email, LinkedIn, WhatsApp → positive response leading to an intro (meeting, virtual call, phone call) → **prospect** → real requirement → **lead**, qualified → **opportunity board**, Admin assigns the TA.

Plus deactivate (soft) and Admin-only permanent delete for campaigns, prospects, leads and targets, singly or in bulk.

## Decisions (Product Owner)

1. Gauri is the Lead Gen head. Shoeb is a normal Lead Gen member; there is no researcher role.
2. A positive response is an outcome the log already has: *interested* or *meeting booked*.
3. TA is chosen by Admin. Lead Gen takes no action after the move.
4. A lead is ready for the board when it carries: tentative budget, experience range, location, JD, quantity, working hours and days, onsite/hybrid/remote, duration.
5. Deactivate, not delete, for Admin and the Lead Gen head. Hard delete is Admin-only clean-up.
6. The Sales hand-off stays optional.

## Units

| Unit | What | Where |
|---|---|---|
| M71 | Schema (targets, audit log, deactivation, qualification, duration), WhatsApp, pure rules, `isLeadgenHead`, audit writer | `lib/ddl.ts`, `scripts/migrate.ts`, `lib/schema.ts`, `lib/leadgen-rules.ts`, `lib/leadgen-audit.ts` |
| M72 | Import loads targets; targets list, touches, park, bulk assign; funnel | `lib/leadgen-targets.ts`, `app/api/leadgen/targets/**`, `components/campaign-targets.tsx` |
| M73 | Promote a target to a prospect | `promoteTarget()`, `app/api/leadgen/targets/[id]/promote` |
| M74 | Requirement details, move to board, Needs TA | `lib/leadgen-board.ts`, `components/lead-qualification.tsx`, `lib/lists/load/pipeline.ts` |
| M75 | Deactivate, reactivate, delete; bulk UI | `lib/leadgen-lifecycle.ts`, `app/api/leadgen/bulk/**`, `components/lifecycle.tsx` |

## As built, where it differs from the plan

- **`logActivity` was not relaxed.** Touches on a target go through `logTouch()` in `lib/leadgen-targets.ts`, which keeps the counters, status and activity in one transaction without loosening the prospect-or-lead rule everyone else relies on.
- **Bulk routes** are `/api/leadgen/bulk/[entity]/status` and `/delete`, one pair for the four record types, not eight files.
- **A new person at a company that is already a prospect is loaded as a target** (the plan said skip). Only an existing client is skipped. The target joins that prospect when promoted.
- **A touch on a parked target reopens it.**
- **The lead's summary and BANT travel in the opportunity's stage-history note**, because requirements have no notes column.
- **The intro's date becomes a follow-up** on the new activity, so it appears in the owner's follow-ups panel.
- **`tests/access-regression.test.ts` is unchanged.** Its fingerprint covers the old paths, none of which moved. The new routes are pinned in `tests/leadgen-access.test.ts`.
- **Three fixes found on the way:** `prospect_contacts.notes` was only ever a migration, so a database built fresh lacked it and an import or promote failed (now in the base DDL); a touch with no next date left the previous one behind; and Apollo's First Name and Last Name columns were not recognised, so a raw Apollo export imported nothing. All three have tests.

## Open points from the plan, answered by the build

1. Campaign hard delete **detaches** its prospects rather than blocking. Built that way; a promoted target's history is kept on its prospect.
2. Requirements from a lead start at stage *Requirement*.
3. Targets are parked by hand. Automatic parking is G-LED-13.
4. Existing campaign prospects stay prospects.

## Release

The migration is additive: run `npm run db:migrate` on production before the code is deployed. Nothing is dropped or renamed, so the previous image still runs against the new schema. Production credentials and the deploy are the Product Owner's. Existing accounts need no change: a Lead Gen user who should see and hand out every target, and deactivate rows, is flagged team lead.
