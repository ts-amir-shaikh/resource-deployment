import { z } from 'zod';
import { CANDIDATE_SOURCE_VALUES, sourceNeedsPartnerName, sourceAllowsBenchLink } from './utils';
import { USER_ROLES } from './schema';
import {
  APPROVAL_CADENCES,
  ENTRY_TYPES,
  MAX_DAY_HOURS,
  TASK_KINDS,
  TIMESHEET_VERSIONS,
  isIsoDate,
} from './timesheet-rules';
import {
  ACTIVITY_OUTCOMES,
  ACTIVITY_TYPES,
  CAMPAIGN_CHANNELS,
  CAMPAIGN_STATUSES,
  PROSPECT_SOURCES,
  SETTABLE_PROSPECT_STAGES,
  INTRO_KINDS,
  SETTABLE_TARGET_STATUSES,
  TARGET_TOUCH_TYPES,
  TEMPERATURES,
} from './leadgen-rules';
import { ACCOUNT_RATINGS, CHANGE_NOTE_MAX, EXTRA_LABEL_MAX, MAX_EXTRA_SCORES, MAX_SCORE, MIN_SCORE, isPeriod } from './review-rules';
import { LEAVE_TYPES } from './leave-rules';

/**
 * A link to a document that lives somewhere else.
 *
 * Scheme-restricted because this value is rendered as an anchor: left open,
 * `javascript:alert(1)` is a perfectly good string that becomes a script when a
 * colleague clicks the row. Parsed rather than pattern-matched, so oddities
 * like `HTTPS://` or a leading space resolve properly instead of slipping past
 * a regex.
 */
const optionalUrl = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === '' ? undefined : v))
  .refine(
    (v) => {
      if (v === undefined) return true;
      try {
        return ['http:', 'https:'].includes(new URL(v).protocol);
      } catch {
        return false;
      }
    },
    { message: 'Enter a full link starting with http:// or https://' },
  );

const optionalStr = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === '' ? undefined : v));

const optionalEmail = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v === '' ? undefined : v))
  .refine((v) => v === undefined || z.string().email().safeParse(v).success, {
    message: 'Enter a valid email address',
  });

const dateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');

const optionalDate = z
  .string()
  .optional()
  .transform((v) => (v === '' ? undefined : v))
  .refine((v) => v === undefined || /^\d{4}-\d{2}-\d{2}$/.test(v), {
    message: 'Use a valid date',
  });

const currency = z.enum(['INR', 'AED', 'USD']).default('INR');

const money = z.coerce.number().min(0, 'Cannot be negative');
// z.literal('') comes FIRST in these unions on purpose. Number('') is 0, so
// a leading z.coerce.number().min(0) happily matches an empty field and
// stores 0 — which then renders as "₹0" where the value was simply never
// entered. Matching the empty string first keeps blank meaning blank.
const optionalMoney = z
  .union([z.literal(''), z.coerce.number().min(0)])
  .optional()
  .transform((v) => (v === '' || v === undefined ? undefined : Number(v)));

/* ── Resources ─────────────────────────────────────────────── */

export const resourceSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required'),
    email: z.string().trim().email('Enter a valid email address'),
    mobile: optionalStr,
    designation: optionalStr,
    currentCtc: optionalMoney,
    revisedCtc: optionalMoney,
    revisedEffectiveFrom: optionalDate,
    primarySkill: optionalStr,
    secondarySkill: optionalStr,
    otherSkills: z.array(z.string().trim().min(1)).default([]),
  })
  .refine((d) => !(d.revisedCtc !== undefined && !d.revisedEffectiveFrom), {
    message: 'Revised CTC needs an effective-from date',
    path: ['revisedEffectiveFrom'],
  });

/**
 * M68: recording that a resource has left. `endOpenDeployments` is the
 * operator's tick after seeing which deployments run past the date (D17) —
 * without it, the route refuses rather than ending them quietly.
 */
export const resourceExitSchema = z.object({
  exitDate: dateStr,
  exitNotes: optionalStr,
  // Not the shared `flag` helper: that is declared further down this file,
  // and this schema is built while the module is still initialising.
  endOpenDeployments: z.coerce.boolean().default(false),
});

/* ── Clients ───────────────────────────────────────────────── */

export const clientSchema = z.object({
  companyName: z.string().trim().min(1, 'Company name is required'),
  spocName: optionalStr,
  spocEmail: optionalEmail,
  spocMobile: optionalStr,
  spocDesignation: optionalStr,
  accountName: optionalStr,
  accountEmail: optionalEmail,
  accountMobile: optionalStr,
  altSpocName: optionalStr,
  altSpocEmail: optionalEmail,
  altSpocMobile: optionalStr,
  altSpocDesignation: optionalStr,
});

/* ── Projects ──────────────────────────────────────────────── */

export const projectSchema = z.object({
  clientId: z.coerce.number().int().positive('Select a client'),
  projectName: z.string().trim().min(1, 'Project name is required'),
  managerName: optionalStr,
  managerEmail: optionalEmail,
  managerMobile: optionalStr,
  managerDesignation: optionalStr,
});

/* ── Deployments ───────────────────────────────────────────── */

export const deploymentSchema = z
  .object({
    resourceId: z.coerce.number().int().positive('Select a resource'),
    projectId: z.coerce.number().int().positive('Select a project'),
    /** Nullable — an agreement/PO backing this deployment is optional. */
    agreementId: z
      .union([z.coerce.number().int().positive(), z.literal(''), z.null()])
      .optional()
      .transform((v) =>
        v === '' || v === null || v === undefined ? undefined : Number(v),
      ),
    currency,
    deploymentType: z.enum(['billable', 'shadow']),
    allocationPercentage: z.coerce
      .number()
      .int()
      .min(1, 'Allocation must be at least 1%')
      .max(100, 'Allocation cannot exceed 100%'),
    /**
     * D18: hours in a full working day on this deployment. Blank means "work
     * it out from the allocation" on create and "leave as it is" on edit.
     * '' comes first so z.coerce.number() cannot turn it into 0.
     */
    fullDayHours: z
      .union([
        z.literal(''),
        z.coerce.number().min(1, 'At least 1 hour').max(MAX_DAY_HOURS, `At most ${MAX_DAY_HOURS} hours`),
      ])
      .optional()
      .transform((v) => (v === '' || v === undefined ? undefined : Number(v))),
    startDate: dateStr,
    endDate: optionalDate,
    billingAmount: money.default(0),
    commissionAmount: money.default(0),
    operationsOverhead: money.default(0),
    gstApplicable: z.coerce.boolean().default(true),
  })
  .refine((d) => !d.endDate || d.endDate >= d.startDate, {
    message: 'End date cannot be before the start date',
    path: ['endDate'],
  })
  .refine((d) => d.currency === 'INR' || !d.gstApplicable, {
    message: 'GST is an Indian tax and cannot apply to a foreign-currency engagement',
    path: ['gstApplicable'],
  })
  .refine((d) => d.deploymentType !== 'billable' || d.billingAmount > 0, {
    message: 'Billable deployments need a billing amount',
    path: ['billingAmount'],
  })
  .refine((d) => d.commissionAmount <= d.billingAmount, {
    message: 'Commission cannot exceed the billing amount',
    path: ['commissionAmount'],
  })
  // Shadow deployments carry no billing; normalise rather than reject.
  .transform((d) =>
    d.deploymentType === 'shadow'
      ? { ...d, billingAmount: 0, commissionAmount: 0, operationsOverhead: 0, gstApplicable: false }
      : d,
  );

export const endDeploymentSchema = z.object({
  endDate: dateStr,
});

/* ── Agreements ────────────────────────────────────────────── */

const agreementResourceEntry = z.object({
  resourceId: z.coerce.number().int().positive(),
  billingAmount: money.default(0),
});

/** The bare field shape, kept separate so correction can reuse it minus the
 *  project. Refinements are applied by each schema below. */
const agreementBase = z.object({
  projectId: z.coerce.number().int().positive('Select a project'),
  agreementNumber: optionalStr,
  title: z.string().trim().min(1, 'Title is required'),
  scope: z.enum(['individual', 'team']),
  currency,
  value: money.refine((v) => v > 0, 'Agreement value is required'),
  startDate: dateStr,
  endDate: dateStr,
  notes: optionalStr,
  resources: z.array(agreementResourceEntry).default([]),
});

export const agreementSchema = agreementBase
  .refine((d) => d.endDate >= d.startDate, {
    message: 'End date cannot be before the start date',
    path: ['endDate'],
  })
  .refine((d) => d.resources.length > 0, {
    message: 'Add at least one resource',
    path: ['resources'],
  })
  .refine((d) => d.scope !== 'individual' || d.resources.length === 1, {
    message: 'An individual agreement covers exactly one resource',
    path: ['resources'],
  });

/** Renewal reuses the create shape; the parent link comes from the URL. */
export const agreementRenewSchema = agreementSchema;

/** In-place edits are limited to fields that do not alter commercial terms. */
export const agreementEditSchema = z.object({
  agreementNumber: optionalStr,
  title: z.string().trim().min(1, 'Title is required'),
  notes: optionalStr,
});

/**
 * Correcting a mis-keyed agreement, as distinct from renewing one.
 *
 * Renewal is for terms that genuinely changed and must stay diffable; a
 * correction is for terms that were never right in the first place, where a
 * new version would record a change that never happened. Same shape as create,
 * minus the project (moving an agreement between projects would orphan the
 * deployments and invoices already hanging off it), plus an explicit
 * acknowledgement when invoices already reference these numbers.
 */
export const agreementCorrectSchema = agreementBase
  .omit({ projectId: true })
  .extend({
    /** Required when invoices exist — see the correct route. */
    acknowledgeInvoices: z.coerce.boolean().default(false),
    correctionReason: z.string().trim().min(1, 'Say what was wrong — it is kept in the notes'),
  })
  .refine((d) => d.endDate >= d.startDate, {
    message: 'End date cannot be before the start date',
    path: ['endDate'],
  })
  .refine((d) => d.resources.length > 0, {
    message: 'Add at least one resource',
    path: ['resources'],
  })
  .refine((d) => d.scope !== 'individual' || d.resources.length === 1, {
    message: 'An individual agreement covers exactly one resource',
    path: ['resources'],
  });

/* ── Invoices ──────────────────────────────────────────────── */

/**
 * One billed resource, with the day count behind their share.
 *
 * `workingDays` absent is meaningful rather than missing: it says this line is
 * a flat monthly rate and nothing is being pro-rated, which is how invoices
 * were raised before these fields existed. The dates are unbounded here on
 * purpose — a deployment date before the period simply means "already on it",
 * and `invoiceLineMath` clamps both ends to the period rather than rejecting
 * them, so re-using last month's lines on this month's invoice is not an error.
 */
const invoiceLineEntry = z
  .object({
    resourceId: z.coerce.number().int().positive('Select a resource'),
    monthlyRate: money.default(0),
    workingDays: z
      .union([z.literal(''), z.null(), z.coerce.number()])
      .optional()
      .transform((v) => (v === '' || v === null || v === undefined ? undefined : Number(v)))
      .refine((v) => v === undefined || (v > 0 && v <= 31), {
        message: 'Working days must be between 1 and 31',
      }),
    paidLeaveDays: z.coerce.number().min(0, 'Paid leave cannot be negative').default(0),
    unpaidLeaveDays: z.coerce.number().min(0, 'Unpaid leave cannot be negative').default(0),
    deploymentDate: optionalDate,
    lastWorkingDate: optionalDate,
  })
  .refine(
    (d) => !d.deploymentDate || !d.lastWorkingDate || d.lastWorkingDate >= d.deploymentDate,
    {
      message: 'Last working date cannot be before the deployment date',
      path: ['lastWorkingDate'],
    },
  )
  .refine(
    (d) =>
      d.workingDays === undefined ||
      d.paidLeaveDays + d.unpaidLeaveDays <= d.workingDays,
    {
      message: 'Paid and unpaid leave together cannot exceed the working days in the month',
      path: ['unpaidLeaveDays'],
    },
  )
  // M59: closes the silent case M57 shipped with. Without a day count the line
  // is a flat month and every leave figure on it is ignored — so a biller who
  // recorded leave and skipped the day count was billing a full month while
  // believing they had deducted something. Refused rather than resolved
  // quietly: the fix is one field, and only they know which way they meant it.
  .refine(
    (d) =>
      d.workingDays !== undefined ||
      (d.paidLeaveDays === 0 && d.unpaidLeaveDays === 0),
    {
      message: 'Enter the working days in the month before recording leave against this line',
      path: ['workingDays'],
    },
  );

export const invoiceSchema = z
  .object({
    projectId: z.coerce.number().int().positive('Select a project'),
    agreementId: z
      .union([z.coerce.number().int().positive(), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v === '' || v === null || v === undefined ? undefined : Number(v))),
    invoiceNumber: optionalStr,
    scope: z.enum(['individual', 'team']),
    currency,
    /**
     * Rate to INR on the day the invoice is raised. Required above 0 for a
     * non-INR invoice and pinned to 1 for INR — captured now because a later
     * reporting module cannot reconstruct the rate that applied back then.
     */
    fxRateToInr: z.coerce.number().positive('Enter the exchange rate').default(1),
    periodFrom: dateStr,
    periodTo: dateStr,
    amount: money.refine((v) => v > 0, 'Invoice amount is required'),
    gstAmount: money.default(0),
    invoiceDate: optionalDate,
    dueDate: optionalDate,
    notes: optionalStr,
    lines: z.array(invoiceLineEntry).default([]),
  })
  .refine((d) => d.periodTo >= d.periodFrom, {
    message: 'Period end cannot be before period start',
    path: ['periodTo'],
  })
  .refine((d) => new Set(d.lines.map((l) => l.resourceId)).size === d.lines.length, {
    message: 'A resource can only appear once on an invoice',
    path: ['lines'],
  })
  .refine((d) => d.currency === 'INR' || d.gstAmount === 0, {
    message: 'GST is an Indian tax and cannot apply to a foreign-currency invoice',
    path: ['gstAmount'],
  })
  .refine((d) => d.currency !== 'INR' || d.fxRateToInr === 1, {
    message: 'An INR invoice has an exchange rate of 1',
    path: ['fxRateToInr'],
  })
  .refine((d) => !d.dueDate || !d.invoiceDate || d.dueDate >= d.invoiceDate, {
    message: 'Due date cannot be before the invoice date',
    path: ['dueDate'],
  });

/**
 * M70: the correction a collected invoice will accept. Deliberately not a
 * `.partial()` of invoiceSchema — that would pass the money through the
 * moment someone posts it, and the whole point is that it cannot. The route
 * narrows again through `collectedInvoicePatch`; this schema only settles
 * the shape of what arrives.
 */
export const collectedInvoiceSchema = z.object({
  invoiceNumber: optionalStr,
  invoiceDate: optionalDate,
  dueDate: optionalDate,
  collectedDate: dateStr,
  notes: optionalStr,
});

export const invoiceAdvanceSchema = z.object({
  /** Omit to advance exactly one step. */
  targetStatus: z
    .enum(['raised', 'pending_collection', 'collected'])
    .optional(),
});

export const invoiceBulkAdvanceSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1, 'Select at least one invoice'),
  targetStatus: z.enum(['raised', 'pending_collection', 'collected']),
});

/* ── Opportunities ─────────────────────────────────────────── */

const optionalInt = z
  .union([z.literal(''), z.coerce.number().int().min(0)])
  .optional()
  .transform((v) => (v === '' || v === undefined ? undefined : Number(v)));

export const opportunitySchema = z
  .object({
    /**
     * Exactly one of clientId / prospectId, or neither with a typed name for
     * a brand-new prospect (M46 creates the row). companyName is kept as a
     * denormalised label so existing readers keep working.
     */
    clientId: z
      .union([z.coerce.number().int().positive(), z.literal(''), z.null()])
      .optional()
      .transform((v) =>
        v === '' || v === null || v === undefined ? undefined : Number(v),
      ),
    prospectId: z
      .union([z.coerce.number().int().positive(), z.literal(''), z.null()])
      .optional()
      .transform((v) =>
        v === '' || v === null || v === undefined ? undefined : Number(v),
      ),
    companyName: z.string().trim().min(1, 'Company name is required'),
    title: z.string().trim().min(1, 'Title is required'),

    experienceMin: optionalInt,
    experienceMax: optionalInt,
    primarySkill: optionalStr,
    secondarySkill: optionalStr,
    otherSkills: z.array(z.string().trim().min(1)).default([]),

    workMode: z.enum(['onsite', 'hybrid', 'remote']).optional(),
    location: optionalStr,
    timezone: optionalStr,
    engagementType: z.enum(['c2h', 'contract', 'permanent', 'pilot']).optional(),

    requiredCount: z.coerce
      .number()
      .int()
      .min(1, 'At least one position is required')
      .max(999),
    currency,
    budgetMin: optionalMoney,
    budgetMax: optionalMoney,
    /** Overrides budget × positions. Blank falls back to the derivation. */
    dealValue: optionalMoney,
    // What we can offer a candidate, as distinct from what the client pays.
    // TA sees this in place of the client budget.
    hiringBudgetMin: optionalMoney,
    hiringBudgetMax: optionalMoney,

    jdContent: optionalStr,
    workingDays: optionalStr,
    workingHours: optionalStr,

    /**
     * How the client is described on the public job board, and whether to name
     * them outright. On the requirement form because that form is Admin-only —
     * how a client is described publicly is a commercial decision, and the
     * listing modal that TA can open only shows these read-only.
     */
    publicCompanyLabel: optionalStr,
    showClientName: z.coerce.boolean().default(false),

    priority: z.enum(['low', 'medium', 'high']).default('medium'),
    nextStep: optionalStr,
    nextStepDate: optionalDate,
    /**
     * M66: raised from a lead (D4). The route checks the lead is one this
     * person may raise from, and takes the company and owners from it.
     */
    leadId: z
      .union([z.literal(''), z.null(), z.coerce.number().int().positive()])
      .optional()
      .transform((v) => (v === '' || v == null ? undefined : Number(v))),
  })
  .refine(
    (d) =>
      d.experienceMin === undefined ||
      d.experienceMax === undefined ||
      d.experienceMax >= d.experienceMin,
    { message: 'Max experience cannot be below min', path: ['experienceMax'] },
  )
  .refine(
    (d) =>
      d.budgetMin === undefined ||
      d.budgetMax === undefined ||
      d.budgetMax >= d.budgetMin,
    { message: 'Max budget cannot be below min', path: ['budgetMax'] },
  )
  .refine(
    (d) =>
      d.hiringBudgetMin === undefined ||
      d.hiringBudgetMax === undefined ||
      d.hiringBudgetMax >= d.hiringBudgetMin,
    { message: 'Max hiring budget cannot be below min', path: ['hiringBudgetMax'] },
  );

export const stageMoveSchema = z
  .object({
    toStage: z.enum([
      'requirement',
      'qualification',
      'budgeting',
      'candidate_mapping',
      'interview',
      'agreement',
      'won',
      'lost',
      'hold',
    ]),
    note: optionalStr,
    /** Required when parking or closing a deal out. */
    closedReason: optionalStr,
  })
  .refine((d) => !['lost', 'hold'].includes(d.toStage) || Boolean(d.closedReason), {
    message: 'A reason is required when marking an opportunity lost or on hold',
    path: ['closedReason'],
  });

const commentBase = z.object({
  body: z.string().trim().min(1, 'Comment cannot be empty'),
  isFollowup: z.coerce.boolean().default(false),
  followUpDate: optionalDate,
});

/**
 * Internal comments carry NO author field. The name comes from the session, so
 * a signed-in user cannot post under someone else's name — which matters now
 * that these rows drive per-recruiter dashboards.
 */
export const commentSchema = commentBase.refine(
  (d) => !d.isFollowup || Boolean(d.followUpDate),
  { message: 'Pick a date for the follow-up', path: ['followUpDate'] },
);

/** The public share route has no session, so a consultant types their name. */
export const shareCommentSchema = commentBase
  .extend({ author: z.string().trim().min(1, 'Your name is required') })
  .refine((d) => !d.isFollowup || Boolean(d.followUpDate), {
    message: 'Pick a date for the follow-up',
    path: ['followUpDate'],
  });

/* ── Candidates ────────────────────────────────────────────── */

export const candidateSchema = z
  .object({
    name: z.string().trim().min(1, 'Name is required'),
    email: optionalEmail,
    mobile: optionalStr,
    currentDesignation: optionalStr,
    experienceYears: z
      .union([z.literal(''), z.coerce.number().min(0).max(60)])
      .optional()
      .transform((v) => (v === '' || v === undefined ? undefined : Number(v))),

    primarySkill: optionalStr,
    secondarySkill: optionalStr,
    otherSkills: z.array(z.string().trim().min(1)).default([]),

    currentCtc: optionalMoney,
    expectedCtc: optionalMoney,
    noticePeriodDays: optionalInt,
    lastWorkingDate: optionalDate,
    location: optionalStr,
    resumeUrl: optionalUrl,

    source: z.enum(CANDIDATE_SOURCE_VALUES),
    sourceName: optionalStr,
    resourceId: z
      .union([z.coerce.number().int().positive(), z.literal(''), z.null()])
      .optional()
      .transform((v) =>
        v === '' || v === null || v === undefined ? undefined : Number(v),
      ),
    notes: optionalStr,
  })
  .refine((d) => !sourceNeedsPartnerName(d.source) || Boolean(d.sourceName), {
    message: 'Name the partner, agency, or person this candidate came from',
    path: ['sourceName'],
  })
  .refine((d) => sourceAllowsBenchLink(d.source) || d.resourceId === undefined, {
    message: 'Only in-house candidates can be linked to a bench resource',
    path: ['resourceId'],
  })
  // A source with no third party carries no source name — including 'self',
  // where the person who found them is recorded as the author instead.
  .transform((d) =>
    sourceNeedsPartnerName(d.source) ? d : { ...d, sourceName: undefined },
  );

export const candidateMappingSchema = z.object({
  candidateId: z.coerce.number().int().positive('Select a candidate'),
  status: z
    .enum([
      'mapped',
      'screening',
      'submitted',
      'interview',
      'selected',
      'offered',
      'joined',
      'rejected',
      'withdrawn',
    ])
    .default('mapped'),
  interviewRound: z.coerce.number().int().min(0).max(20).default(0),
  interviewDate: optionalDate,
  feedback: optionalStr,
  expectedBilling: optionalMoney,
  /** M30-5: when they are expected to start, once an offer is out. */
  expectedJoinDate: optionalDate,
});

export const candidateMappingUpdateSchema = candidateMappingSchema.omit({
  candidateId: true,
});

export const convertSchema = z.object({
  projectName: z.string().trim().min(1, 'Project name is required'),
  managerName: optionalStr,
  managerEmail: optionalEmail,
  managerMobile: optionalStr,
  managerDesignation: optionalStr,
  /** Only candidates already marked joined are eligible to deploy. */
  createDeployments: z.coerce.boolean().default(true),
});

export type ResourceInput = z.input<typeof resourceSchema>;
export type ClientInput = z.input<typeof clientSchema>;
export type ProjectInput = z.input<typeof projectSchema>;
export type DeploymentInput = z.input<typeof deploymentSchema>;
export type AgreementInput = z.input<typeof agreementSchema>;
export type InvoiceInput = z.input<typeof invoiceSchema>;

/* ── Referrals (public share link) ─────────────────────────── */

const optionalYears = z
  .union([z.literal(''), z.coerce.number().min(0).max(60)])
  .optional()
  .transform((v) => (v === '' || v === undefined ? undefined : Number(v)));

const optionalDays = z
  .union([z.literal(''), z.coerce.number().int().min(0).max(365)])
  .optional()
  .transform((v) => (v === '' || v === undefined ? undefined : Number(v)));

/**
 * Submitted through the unauthenticated share link, so it is validated
 * strictly and stored in a staging table rather than written into the
 * candidate pool. A contact route for both parties is mandatory: a
 * recommendation nobody can follow up on is not worth a row.
 */
export const referralSchema = z
  .object({
    referrerName: z.string().trim().min(1, 'Your name is required'),
    referrerEmail: optionalEmail,
    referrerMobile: optionalStr,

    candidateName: z.string().trim().min(1, "The candidate's name is required"),
    candidateEmail: optionalEmail,
    candidateMobile: optionalStr,

    experienceYears: optionalYears,
    noticePeriodDays: optionalDays,
    currentCtc: optionalMoney,
    expectedCtc: optionalMoney,
    notes: optionalStr,
  })
  .refine((d) => Boolean(d.referrerEmail || d.referrerMobile), {
    message: 'Add your email or mobile so we can get back to you',
    path: ['referrerEmail'],
  })
  .refine((d) => Boolean(d.candidateEmail || d.candidateMobile), {
    message: "Add the candidate's email or mobile",
    path: ['candidateEmail'],
  });

/**
 * A candidate applying to a listed role.
 *
 * Same destination as a referral — the staging inbox — because the review step
 * before anything reaches the candidate pool matters more for an unauthenticated
 * public form, not less. The referrer fields are filled from the applicant, so
 * one inbox handles both and the `kind` column says which is which.
 */
export const applicationSchema = z
  .object({
    candidateName: z.string().trim().min(1, 'Your name is required'),
    /**
     * Optional: an employee who pointed this person at the role.
     *
     * Free text, and matched to a resource internally. A public form offering a
     * searchable staff list would hand the employee directory to anyone who
     * opened it.
     */
    referrerName: optionalStr,
    referrerEmail: optionalEmail,
    candidateEmail: optionalEmail,
    candidateMobile: optionalStr,
    experienceYears: optionalYears,
    noticePeriodDays: optionalDays,
    currentCtc: optionalMoney,
    expectedCtc: optionalMoney,
    notes: optionalStr,
  })
  .refine((d) => Boolean(d.candidateEmail || d.candidateMobile), {
    message: 'Add your email or mobile so we can reach you',
    path: ['candidateEmail'],
  });

/* ── M26: logging the call to an applicant ─────────────────── */

/**
 * Recording a phone call, which is not the same as deciding anything. The
 * accept/dismiss decision stays on its own route — somebody who has spoken to
 * an applicant has not thereby admitted them to the candidate pool.
 */
export const contactLogSchema = z.object({
  contactStatus: z.enum(['not_contacted', 'attempted', 'reached', 'unreachable']),
  contactNote: optionalStr,
});

/* ── M29: interview rounds ─────────────────────────────────── */

/**
 * One panel member. A typed name, because no interviewer has a login today —
 * see M31 in the plan for where that changes. `name` is required: "the panel"
 * as an anonymous collective is how feedback ends up attributable to nobody.
 */
const panelMemberSchema = z.object({
  name: z.string().trim().min(1, 'Name the interviewer'),
  designation: optionalStr,
});

const interviewBase = z.object({
  round: z.coerce.number().int().min(1, 'Rounds start at 1').max(20),
  mode: z.enum(['internal_screening', 'client_round', 'final']).default('internal_screening'),
  scheduledAt: optionalDate,
  heldAt: optionalDate,
  /**
   * Absent means the round is scheduled but has not happened — that is how
   * upcoming interviews are found, so it must stay distinguishable from a
   * round that happened and went badly.
   */
  outcome: z
    .union([z.literal(''), z.enum(['pass', 'fail', 'hold', 'no_show'])])
    .optional()
    .transform((v) => (v === '' || v === undefined ? undefined : v)),
  feedback: optionalStr,
  recommendation: optionalStr,
  questionsAsked: optionalStr,
  panel: z.array(panelMemberSchema).max(8, 'Eight interviewers is plenty').default([]),
  /**
   * The stage to move the candidate to in the same request.
   *
   * The whole point of M29: logging an outcome and moving the candidate were
   * two separate edits, which is why the second one often did not happen. A
   * suggested value, never a forced one — a recruiter can log a pass and still
   * hold the candidate, so this is optional rather than derived from outcome.
   */
  moveStatus: z
    .union([
      z.literal(''),
      z.enum([
        'mapped',
        'screening',
        'submitted',
        'interview',
        'selected',
        'offered',
        'joined',
        'rejected',
        'withdrawn',
      ]),
    ])
    .optional()
    .transform((v) => (v === '' || v === undefined ? undefined : v)),
});

export const interviewSchema = interviewBase.refine(
  (d) => d.outcome === undefined || Boolean(d.feedback),
  {
    message: 'An outcome needs feedback behind it — say why',
    path: ['feedback'],
  },
);

export const interviewUpdateSchema = interviewSchema;

export type InterviewInput = z.input<typeof interviewSchema>;

/**
 * The People form (R2). Only the shape is checked here; what an account may
 * look like and who may change it is lib/accounts/policy.ts, which the form
 * and this route share.
 */
export const accountSchema = z.object({
  name: z.string().trim().min(1, 'Enter a name').max(120),
  email: z
    .string()
    .trim()
    .max(254)
    .nullish()
    .transform((v) => (v ? v : null)),
  role: z.enum(USER_ROLES),
  isTeamLead: z.boolean().default(false),
  interviewerDuty: z.boolean().default(false),
  accessUntil: z
    .string()
    .trim()
    .nullish()
    .transform((v) => (v ? v : null)),
  resourceId: z.number().int().positive().nullish().transform((v) => v ?? null),
  active: z.boolean().default(true),
});

/* ── M65: Timesheets ───────────────────────────────────────── */

const isoDate = z.string().refine(isIsoDate, 'Use a valid date');

/**
 * One row of a day. Hours arrive as typed; an empty box is not zero hours of
 * work, it is a row the resource has not filled in — so '' is refused rather
 * than coerced (the z.coerce.number() trap that once wrote silent zeros).
 */
const timesheetRow = z.object({
  entryType: z.enum(ENTRY_TYPES),
  hours: z
    .union([z.literal(''), z.coerce.number()])
    .refine((v) => v !== '', 'Enter the hours')
    .transform((v) => Number(v))
    .refine((v) => Number.isFinite(v) && v >= 0 && v <= MAX_DAY_HOURS, `Hours must be 0 to ${MAX_DAY_HOURS}`),
  task: optionalStr,
  /** D17: the fixed "No client tasks assigned" task. Only on a work row; billable deployments only (checked on the server). */
  taskKind: z
    .union([z.literal(''), z.enum(TASK_KINDS), z.null()])
    .optional()
    .transform((v) => (v === '' || v == null ? null : v)),
}).refine((r) => r.taskKind == null || r.entryType === 'work', {
  message: 'Only a work entry can be "No client tasks assigned"',
  path: ['taskKind'],
});

/**
 * A whole day, replaced in one go. An empty `rows` clears the day. Whether
 * one row or several are allowed depends on the deployment's version, which
 * only the server knows — checked in lib/timesheets.ts, not here.
 */
export const timesheetDaySchema = z
  .object({
    deploymentId: z.coerce.number().int().positive(),
    date: isoDate,
    rows: z.array(timesheetRow).max(24),
  })
  .refine((d) => d.rows.reduce((s, r) => s + r.hours, 0) <= MAX_DAY_HOURS, {
    message: `A day cannot hold more than ${MAX_DAY_HOURS} hours`,
    path: ['rows'],
  });

export const timesheetSubmitSchema = z
  .object({
    from: isoDate,
    to: isoDate,
    deploymentId: z.coerce.number().int().positive().optional(),
  })
  .refine((d) => d.to >= d.from, { message: 'The range ends before it starts', path: ['to'] });

/** Approve or reject whole days. A rejection needs a reason the resource can act on. */
export const timesheetReviewSchema = z
  .object({
    action: z.enum(['approve', 'reject']),
    days: z
      .array(z.object({ deploymentId: z.coerce.number().int().positive(), date: isoDate }))
      .min(1, 'Select at least one day')
      .max(500),
    reason: optionalStr,
  })
  .refine((d) => d.action === 'approve' || Boolean(d.reason), {
    message: 'Give a reason for the rejection',
    path: ['reason'],
  });

/** Admin's per-deployment settings (D9, D10, D3). '' means "use the project default". */
export const deploymentTimesheetSchema = z.object({
  timesheetVersion: z
    .union([z.literal(''), z.enum(TIMESHEET_VERSIONS), z.null()])
    .optional()
    .transform((v) => (v === '' || v == null ? null : v)),
  fullDayHours: z.coerce.number().min(1, 'At least 1 hour').max(MAX_DAY_HOURS, `At most ${MAX_DAY_HOURS} hours`),
  approvalCadence: z.enum(APPROVAL_CADENCES),
});

export const projectTimesheetSchema = z.object({
  timesheetVersion: z.enum(TIMESHEET_VERSIONS),
});

export const holidaySchema = z.object({
  holidayDate: isoDate,
  name: z.string().trim().min(1, 'Name the holiday').max(120),
  clientId: z
    .union([z.literal(''), z.coerce.number().int().positive(), z.null()])
    .optional()
    .transform((v) => (v === '' || v == null ? null : Number(v))),
});

/* ── M66: Leadgen pipeline ─────────────────────────────────── */

/** '' and null both mean "none"; a number is an id. Literal first — see optionalMoney. */
const optionalId = z
  .union([z.literal(''), z.null(), z.coerce.number().int().positive()])
  .optional()
  .transform((v) => (v === '' || v == null ? null : Number(v)));

/**
 * An owner: absent means "leave it as it is", '' or null means "nobody". The
 * difference matters on edit, where a member's form has no owner field and
 * must not read as clearing the owner.
 */
const ownerId = z
  .union([z.literal(''), z.null(), z.coerce.number().int().positive()])
  .optional()
  .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : Number(v)));

const optionalEnum = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.literal(''), z.null(), z.enum(values)])
    .optional()
    .transform((v) => (v === '' || v == null ? null : v));

const flag = z.coerce.boolean().default(false);

export const prospectContactSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(120),
  designation: optionalStr,
  email: optionalEmail,
  mobile: optionalStr,
  linkedin: optionalUrl,
  isPrimary: flag,
});

/**
 * One schema for create and edit. Whether the owner may be changed is a
 * row-level question the route answers (only a head or Admin reassigns);
 * whether the stage move is allowed is lib/leadgen-rules.ts.
 */
export const prospectSchema = z
  .object({
    companyName: z.string().trim().min(1, 'Company name is required').max(200),
    stage: z.enum(SETTABLE_PROSPECT_STAGES).default('new'),
    temperature: z.enum(TEMPERATURES).default('cold'),
    ownerUserId: ownerId,
    source: optionalEnum(PROSPECT_SOURCES),
    campaignId: optionalId,
    website: optionalUrl,
    industry: optionalStr,
    location: optionalStr,
    notes: optionalStr,
    deadReason: optionalStr,
    /** Create only: the first contacts, entered on the same form. */
    contacts: z.array(prospectContactSchema).max(20).default([]),
    /** Q6: the user saw the duplicate warning and chose to go ahead. */
    confirmDuplicate: flag,
  })
  .refine((d) => d.stage !== 'dead' || Boolean(d.deadReason), {
    message: 'Give a reason for marking the prospect dead',
    path: ['deadReason'],
  });

export const campaignSchema = z
  .object({
    name: z.string().trim().min(1, 'Name the campaign').max(200),
    segment: optionalStr,
    channel: z.enum(CAMPAIGN_CHANNELS).default('mixed'),
    startDate: optionalDate,
    endDate: optionalDate,
    status: z.enum(CAMPAIGN_STATUSES).default('planned'),
    ownerUserId: ownerId,
    notes: optionalStr,
  })
  .refine((d) => !d.startDate || !d.endDate || d.endDate >= d.startDate, {
    message: 'The campaign ends before it starts',
    path: ['endDate'],
  });

/** R2/R4. On a prospect, a lead, or both. */
export const activitySchema = z
  .object({
    prospectId: optionalId,
    leadId: optionalId,
    campaignId: optionalId,
    contactId: optionalId,
    type: z.enum(ACTIVITY_TYPES),
    activityDate: dateStr,
    outcome: optionalEnum(ACTIVITY_OUTCOMES),
    notes: optionalStr,
    nextFollowUp: optionalDate,
    attendees: optionalStr,
    nextStep: optionalStr,
    /** R4: the form's "move to Meeting set" tick. */
    advanceStage: flag,
  })
  .refine((d) => d.prospectId !== null || d.leadId !== null, {
    message: 'An activity belongs to a prospect or a lead',
    path: ['prospectId'],
  })
  .refine((d) => !d.nextFollowUp || d.nextFollowUp >= d.activityDate, {
    message: 'The follow-up is before the activity',
    path: ['nextFollowUp'],
  });

/** M72: one outreach touch on a cold target. A positive outcome is what unlocks promotion. */
export const targetTouchSchema = z
  .object({
    type: z.enum(TARGET_TOUCH_TYPES),
    activityDate: dateStr,
    outcome: optionalEnum(ACTIVITY_OUTCOMES),
    notes: optionalStr,
    nextTouchDate: optionalDate,
  })
  .refine((d) => !d.nextTouchDate || d.nextTouchDate >= d.activityDate, {
    message: 'The next touch is before this one',
    path: ['nextTouchDate'],
  });

/**
 * M73: promote a target. The intro is what the positive response led to: an
 * in-person meeting, a virtual call or a phone call, on a date. `attachProspectId`
 * joins an existing prospect after the user has seen the duplicate warning;
 * `confirmNew` creates a new one despite it.
 */
export const targetPromoteSchema = z.object({
  introKind: z.enum(INTRO_KINDS),
  introDate: dateStr,
  notes: optionalStr,
  attachProspectId: optionalId,
  confirmNew: flag,
});

const bulkIds = z.array(z.coerce.number().int().positive()).min(1, 'Pick at least one row').max(500, 'At most 500 at a time');

/** M75: deactivate or reactivate rows. `dryRun` answers without writing; the dialog shows it before the user confirms. */
export const bulkStatusSchema = z.object({
  ids: bulkIds,
  action: z.enum(['deactivate', 'reactivate']),
  reason: optionalStr,
  dryRun: flag,
});

/** M75: permanent delete (Admin). Only rows that are already deactivated; `confirm` must be set unless it is a dry run. */
export const bulkDeleteSchema = z.object({
  ids: bulkIds,
  reason: optionalStr,
  confirm: flag,
  dryRun: flag,
});

/** M72: park or reopen a target. Parking needs a reason; the rule is in targetStatusError(). */
export const targetStatusSchema = z.object({
  status: z.enum(SETTABLE_TARGET_STATUSES),
  parkedReason: optionalStr,
});

/** M72: give a batch of targets an owner (or take it away with null). */
export const targetAssignSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1, 'Pick at least one target').max(500),
  ownerUserId: z
    .union([z.literal(''), z.null(), z.coerce.number().int().positive()])
    .transform((v) => (v === '' || v === null ? null : Number(v))),
});

/**
 * M74: what a lead must carry before it can go to the pipeline board. Blank
 * means "not known yet" and is stored as null, which is why these are not the
 * optionalInt/optionalMoney helpers (they return undefined, and an update that
 * skips undefined could never clear a value). Completeness is judged by
 * qualificationGaps(), not here: a half-filled form saves fine.
 */
const nullableInt = (min: number) =>
  z
    .union([z.literal(''), z.null(), z.coerce.number().int().min(min)])
    .optional()
    .transform((v) => (v === '' || v == null ? null : Number(v)));
const nullableMoney = z
  .union([z.literal(''), z.null(), z.coerce.number().min(0)])
  .optional()
  .transform((v) => (v === '' || v == null ? null : Number(v)));
const nullableText = z
  .union([z.literal(''), z.null(), z.string().trim().max(5000)])
  .optional()
  .transform((v) => (v == null || v === '' ? null : v));

export const leadQualificationSchema = z
  .object({
    currency,
    budgetMin: nullableMoney,
    budgetMax: nullableMoney,
    experienceMin: nullableInt(0),
    experienceMax: nullableInt(0),
    location: nullableText,
    jdContent: nullableText,
    requiredCount: nullableInt(1),
    workingHours: nullableText,
    workingDays: nullableText,
    workMode: z
      .union([z.literal(''), z.null(), z.enum(['onsite', 'hybrid', 'remote'])])
      .optional()
      .transform((v) => (v == null || v === '' ? null : v)),
    durationMonths: nullableInt(1),
  })
  .refine((d) => d.budgetMin === null || d.budgetMax === null || d.budgetMin <= d.budgetMax, {
    message: 'The minimum budget is above the maximum',
    path: ['budgetMin'],
  })
  .refine((d) => d.experienceMin === null || d.experienceMax === null || d.experienceMin <= d.experienceMax, {
    message: 'The minimum experience is above the maximum',
    path: ['experienceMin'],
  });

const leadFields = {
  title: z.string().trim().min(1, 'Say what the need is').max(200),
  summary: optionalStr,
  temperature: z.enum(TEMPERATURES).default('warm'),
  bantBudget: flag,
  bantAuthority: flag,
  bantNeed: flag,
  bantTimeline: flag,
};

/** D4: converting a qualified prospect. The company and owner come from the prospect. */
export const leadConvertSchema = z.object(leadFields);

/** Q5: a lead on an existing client — account growth, no prospect. */
export const leadCreateSchema = z.object({
  ...leadFields,
  clientId: z.coerce.number().int().positive('Pick the client'),
});

export const leadUpdateSchema = z.object({
  ...leadFields,
  /** Only the hand moves in leadMoveError; absent leaves the status as it is. */
  status: z.enum(['open', 'closed_lost']).optional(),
  closedReason: optionalStr,
});

export const leadHandoffSchema = z.object({
  suggestedSalesUserId: optionalId,
});

export const leadAssignSchema = z.object({
  salesOwnerUserId: optionalId,
});

/* ── M67: Skill matrix and monthly reviews ─────────────────── */

const period = z.string().trim().refine(isPeriod, { message: 'Pick a month' });

/** Free text on a review. Blank clears it; capped so a paste cannot bloat a row. */
const reviewText = z
  .string()
  .trim()
  .max(4000, 'Keep this under 4,000 characters')
  .optional()
  .transform((v) => (v === '' || v === undefined ? null : v));

/** A 1–5 score, or none. Literal first: z.coerce.number() reads '' as 0. */
const optionalScore = z
  .union([z.literal(''), z.null(), z.coerce.number().int().min(MIN_SCORE).max(MAX_SCORE)])
  .optional()
  .transform((v) => (v === '' || v == null ? null : Number(v)));

export const performanceReviewStartSchema = z.object({
  deploymentId: z.coerce.number().int().positive('Pick the deployment'),
  period,
});

export const accountReviewStartSchema = z.object({
  clientId: z.coerce.number().int().positive('Pick the client'),
  period,
});

/** A draft is saved whole: every field the form shows, and every score. */
export const performanceReviewSchema = z.object({
  summary: reviewText,
  strengths: reviewText,
  improvements: reviewText,
  clientFeedback: reviewText,
  clientFeedbackBy: z
    .string()
    .trim()
    .max(120)
    .optional()
    .transform((v) => (v === '' || v === undefined ? null : v)),
  clientFeedbackDate: optionalDate.transform((v) => v ?? null),
  scores: z
    .array(
      z.object({
        criterionId: z.coerce.number().int().positive(),
        score: optionalScore,
        note: reviewText,
      }),
    )
    .max(50)
    .default([]),
  /** Criteria added to this review alone; sent whole, like the scores. */
  extraScores: z
    .array(
      z.object({
        label: z.string().trim().min(1, 'Name the criterion').max(EXTRA_LABEL_MAX, `Keep it under ${EXTRA_LABEL_MAX} characters`),
        description: z
          .string()
          .trim()
          .max(200)
          .optional()
          .transform((v) => (v === '' || v === undefined ? null : v)),
        score: optionalScore,
        note: reviewText,
      }),
    )
    .max(MAX_EXTRA_SCORES, `At most ${MAX_EXTRA_SCORES} extra criteria`)
    .default([]),
});

export const accountReviewSchema = z.object({
  rating: optionalEnum(ACCOUNT_RATINGS),
  summary: reviewText,
  risks: reviewText,
  opportunities: reviewText,
  actions: reviewText,
});

/** Submitting: the note saying what changed, required from the second version on (checked in the rules). */
export const reviewSubmitSchema = z.object({
  changeNote: z
    .string()
    .trim()
    .max(CHANGE_NOTE_MAX, `Keep it under ${CHANGE_NOTE_MAX} characters`)
    .optional()
    .transform((v) => (v === '' || v === undefined ? null : v)),
});

/** Q3: Admin sends a submitted review back, or reopens a locked one, and says why. */
export const reviewReturnSchema = z.object({
  reason: z.string().trim().min(1, 'Say what needs to change').max(1000),
});

export const reviewCriterionSchema = z.object({
  label: z.string().trim().min(1, 'Name the criterion').max(120),
  description: reviewText,
});

export const reviewCriterionUpdateSchema = z.object({
  label: z.string().trim().min(1, 'Name the criterion').max(120).optional(),
  /** Absent leaves it as it is — retiring a criterion must not clear it; '' or null clears. */
  description: z
    .union([z.literal(''), z.null(), z.string().trim().max(4000)])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === '' || v === null ? null : v)),
  active: z.boolean().optional(),
  sortOrder: z.coerce.number().int().min(0).max(999).optional(),
});

export const skillSchema = z.object({
  name: z.string().trim().min(1, 'Name the skill').max(80),
});

export const skillUpdateSchema = z.object({
  name: z.string().trim().min(1, 'Name the skill').max(80).optional(),
  active: z.boolean().optional(),
});

/** G-RM-02: a resource's levels, saved together. A null level removes the skill. */
export const resourceSkillsSchema = z.object({
  levels: z
    .array(
      z.object({
        skillId: z.coerce.number().int().positive(),
        level: optionalScore,
      }),
    )
    .max(300),
});
/* ── FSD-21: Leave ─────────────────────────────────────────── */

/**
 * A request for leave. A half day is one day, so `halfDay` with a range is
 * refused rather than guessed at. The days it takes are counted on the server
 * from the dates and the holiday calendar; the request never carries them.
 */
export const leaveApplySchema = z
  .object({
    startDate: isoDate,
    endDate: isoDate,
    halfDay: z.boolean().default(false),
    leaveType: z.enum(LEAVE_TYPES),
    reason: optionalStr,
  })
  .refine((d) => d.endDate >= d.startDate, { message: 'The leave ends before it starts', path: ['endDate'] })
  .refine((d) => !d.halfDay || d.startDate === d.endDate, {
    message: 'A half day is a single day',
    path: ['halfDay'],
  });

/** Approve or reject one request. A rejection needs a reason the resource can act on. */
export const leaveReviewSchema = z
  .object({
    id: z.coerce.number().int().positive(),
    action: z.enum(['approve', 'reject']),
    leaveType: z.enum(LEAVE_TYPES).optional(),
    reason: optionalStr,
  })
  .refine((d) => d.action === 'approve' || Boolean(d.reason), {
    message: 'Give a reason for the rejection',
    path: ['reason'],
  });
