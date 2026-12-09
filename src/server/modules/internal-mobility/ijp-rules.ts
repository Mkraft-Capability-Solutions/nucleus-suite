/**
 * Internal job postings (IJP) — pure rules, free of `server-only` so they are unit tested directly.
 *
 * An internal posting is an APPROVED requisition whose `attributes.internal_posting` is open. Its eligibility
 * rules (minimum tenure, minimum last completed rating, the current manager's notice window) are configured by the
 * recruiter on the posting itself: a rule left null is not applied, never defaulted to an invented figure.
 *
 * An internal application is one `vp_feature_records` row (`kind = internal_job_application`) per employee per
 * requisition, keyed `IJP:<requisitionId>:<employeeId>` so a double submit can never create two applications.
 * Its stage walks `applied -> screening -> interview -> selected -> handed_off`, with `declined` (recruiter) and
 * `withdrawn` (applicant) as the other terminal states. Handing off creates a mobility request in the existing
 * transfer workflow (`hrms_operation_records`, resource `mobility`); the employee master is changed there, never
 * here.
 *
 * Every gate returns a stable `reasonCode` (never prose) so the screen can render it in the viewer's language.
 */
import { z } from "zod";

export const IJP_APPLICATION_KIND = "internal_job_application";
export const IJP_PERMISSION = "talent.mobility";

export const IJP_STAGES = ["applied", "screening", "interview", "selected", "handed_off", "declined", "withdrawn"] as const;
export type IjpStage = (typeof IJP_STAGES)[number];

export const IJP_TERMINAL_STAGES: readonly IjpStage[] = ["handed_off", "declined", "withdrawn"];

/** The recruiter's forward path. `selected` moves on only through the handoff. */
export const IJP_NEXT_STAGE: Readonly<Partial<Record<IjpStage, IjpStage>>> = {
  applied: "screening",
  screening: "interview",
  interview: "selected",
};

export const IJP_ACTIONS = ["acknowledge", "advance", "decline", "withdraw", "handoff"] as const;
export type IjpAction = (typeof IJP_ACTIONS)[number];

export const IJP_POSTING_STATUSES = ["open", "closed"] as const;
export type IjpPostingStatus = (typeof IJP_POSTING_STATUSES)[number];

/** Bounds of the configurable rules; structural validation limits, not statutory or policy values. */
export const IJP_LIMITS = {
  tenureMonthsMax: 600,
  ratingMax: 10,
  noticeDaysMax: 180,
  statementMin: 20,
  statementMax: 2000,
  reasonMin: 10,
  noteMax: 500,
  summaryMax: 1000,
  locationMax: 120,
  planMax: 1000,
} as const;

export function ijpExternalKey(requisitionId: string, employeeId: string): string {
  return `IJP:${requisitionId}:${employeeId}`;
}

// ---------------------------------------------------------------------------
// Request contracts (shared by the route handlers and the service)
// ---------------------------------------------------------------------------

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use the YYYY-MM-DD date format.");

export const eligibilityRulesSchema = z
  .object({
    minTenureMonths: z.number().int().min(0).max(IJP_LIMITS.tenureMonthsMax).nullable(),
    minLastRating: z.number().min(0).max(IJP_LIMITS.ratingMax).nullable(),
    managerNoticeDays: z.number().int().min(0).max(IJP_LIMITS.noticeDaysMax).nullable(),
  })
  .strict();

export type EligibilityRules = z.infer<typeof eligibilityRulesSchema>;

export const postingCommandSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("open"),
      requisitionId: z.guid(),
      opensOn: isoDate,
      closesOn: isoDate,
      targetLocation: z.string().trim().min(1).max(IJP_LIMITS.locationMax),
      summary: z.string().trim().max(IJP_LIMITS.summaryMax).optional(),
      eligibility: eligibilityRulesSchema,
    })
    .strict(),
  z.object({ action: z.literal("close"), requisitionId: z.guid(), reason: z.string().trim().min(IJP_LIMITS.reasonMin).max(IJP_LIMITS.noteMax) }).strict(),
]).superRefine((value, context) => {
  if (value.action === "open" && value.closesOn < value.opensOn) {
    context.addIssue({ code: "custom", path: ["closesOn"], message: "The posting window closes before it opens." });
  }
});

export type PostingCommand = z.infer<typeof postingCommandSchema>;

export const applySchema = z
  .object({
    requisitionId: z.guid(),
    statement: z.string().trim().min(IJP_LIMITS.statementMin).max(IJP_LIMITS.statementMax),
  })
  .strict();

export type ApplyInput = z.infer<typeof applySchema>;

const version = z.number().int().min(1);

export const applicationActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("acknowledge"), version, comment: z.string().trim().max(IJP_LIMITS.noteMax).optional() }).strict(),
  z.object({ action: z.literal("advance"), version, note: z.string().trim().max(IJP_LIMITS.noteMax).optional() }).strict(),
  z.object({ action: z.literal("decline"), version, reason: z.string().trim().min(IJP_LIMITS.reasonMin).max(IJP_LIMITS.noteMax) }).strict(),
  z.object({ action: z.literal("withdraw"), version, reason: z.string().trim().max(IJP_LIMITS.noteMax).optional() }).strict(),
  z.object({ action: z.literal("handoff"), version, effectiveDate: isoDate, developmentPlan: z.string().trim().min(1).max(IJP_LIMITS.planMax) }).strict(),
]);

export type ApplicationActionInput = z.infer<typeof applicationActionSchema>;

// ---------------------------------------------------------------------------
// Dates (calendar facts; UTC date-only so the same rule never differs by zone)
// ---------------------------------------------------------------------------

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function parts(value: string): [number, number, number] | null {
  if (!ISO.test(value)) return null;
  const [y, m, d] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return [y, m, d];
}

/** Whole completed months of service between two ISO dates; null when either date is unusable or reversed. */
export function completedMonths(from: string | null, to: string): number | null {
  if (!from) return null;
  const a = parts(from);
  const b = parts(to);
  if (!a || !b) return null;
  let months = (b[0] - a[0]) * 12 + (b[1] - a[1]);
  if (b[2] < a[2]) months -= 1;
  return months < 0 ? null : months;
}

export function addDays(value: string, days: number): string | null {
  const p = parts(value);
  if (!p) return null;
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + days)).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------------------
// Eligibility
// ---------------------------------------------------------------------------

export const ELIGIBILITY_RULES = ["active", "window", "not_hiring_manager", "tenure", "rating"] as const;
export type EligibilityRule = (typeof ELIGIBILITY_RULES)[number];

export type EligibilityCheck = {
  rule: EligibilityRule;
  passed: boolean;
  /** The configured threshold, when the rule has one. */
  required: number | string | null;
  /** The applicant's own value, when known. */
  actual: number | string | null;
};

export type ApplicantFacts = {
  employeeId: string;
  status: string;
  joiningDate: string | null;
  lastRating: number | null;
};

export type PostingFacts = {
  opensOn: string;
  closesOn: string;
  hiringManagerEmployeeId: string | null;
  rules: EligibilityRules;
};

export type EligibilityVerdict = { eligible: boolean; checks: EligibilityCheck[] };

export function evaluateEligibility(posting: PostingFacts, applicant: ApplicantFacts, today: string): EligibilityVerdict {
  const checks: EligibilityCheck[] = [
    { rule: "active", passed: applicant.status === "active", required: "active", actual: applicant.status },
    { rule: "window", passed: today >= posting.opensOn && today <= posting.closesOn, required: `${posting.opensOn}/${posting.closesOn}`, actual: today },
    { rule: "not_hiring_manager", passed: posting.hiringManagerEmployeeId !== applicant.employeeId, required: null, actual: null },
  ];
  if (posting.rules.minTenureMonths !== null) {
    const tenure = completedMonths(applicant.joiningDate, today);
    checks.push({ rule: "tenure", passed: tenure !== null && tenure >= posting.rules.minTenureMonths, required: posting.rules.minTenureMonths, actual: tenure });
  }
  if (posting.rules.minLastRating !== null) {
    const rating = applicant.lastRating;
    checks.push({ rule: "rating", passed: rating !== null && rating >= posting.rules.minLastRating, required: posting.rules.minLastRating, actual: rating });
  }
  return { eligible: checks.every((check) => check.passed), checks };
}

// ---------------------------------------------------------------------------
// Manager notice and action gates
// ---------------------------------------------------------------------------

export type ApplicationState = {
  stage: IjpStage;
  applicantEmployeeId: string;
  managerEmployeeId: string | null;
  appliedOn: string;
  acknowledgedAt: string | null;
  managerNoticeDays: number | null;
};

export type ManagerClearance = {
  cleared: boolean;
  reason: "acknowledged" | "no_manager" | "notice_elapsed" | "awaiting_acknowledgement";
  /** The date the recruiter may proceed without an acknowledgement; null when acknowledgement is mandatory. */
  noticeEndsOn: string | null;
};

/**
 * The current manager is always told. The recruiter may move past `applied` once the manager acknowledges, or —
 * when the posting sets a notice window — once that window has run. With no window set, acknowledgement is
 * mandatory. An applicant without a manager on record has nobody to notify.
 */
export function managerClearance(state: ApplicationState, today: string): ManagerClearance {
  const noticeEndsOn = state.managerNoticeDays === null ? null : addDays(state.appliedOn, state.managerNoticeDays);
  if (state.managerEmployeeId === null) return { cleared: true, reason: "no_manager", noticeEndsOn };
  if (state.acknowledgedAt !== null) return { cleared: true, reason: "acknowledged", noticeEndsOn };
  if (noticeEndsOn !== null && today >= noticeEndsOn) return { cleared: true, reason: "notice_elapsed", noticeEndsOn };
  return { cleared: false, reason: "awaiting_acknowledgement", noticeEndsOn };
}

export type IjpViewer = { employeeId: string | null; permissions: readonly string[] };

export type IjpCapabilities = {
  read: boolean;
  apply: boolean;
  acknowledgeTeam: boolean;
  acknowledgeAll: boolean;
  recruit: boolean;
  manage: boolean;
};

export function ijpCapabilities(viewer: IjpViewer): IjpCapabilities {
  const has = (suffix: string) => viewer.permissions.includes(`${IJP_PERMISSION}.${suffix}`);
  const linked = viewer.employeeId !== null;
  return {
    read: has("read") || has("team.read") || has("self.read"),
    apply: linked && (has("write") || has("self.write")),
    acknowledgeTeam: linked && has("team.approve"),
    acknowledgeAll: has("approve"),
    recruit: has("approve"),
    manage: has("write"),
  };
}

export type IjpGateReason =
  | "ok"
  | "terminal"
  | "self_decision"
  | "not_manager"
  | "already_acknowledged"
  | "no_manager"
  | "needs_recruiter"
  | "awaiting_manager"
  | "no_next_stage"
  | "not_selected"
  | "not_applicant";

export type IjpActionGate = { action: IjpAction; allowed: boolean; reason: IjpGateReason };

export function applicationActionGates(state: ApplicationState, viewer: IjpViewer, today: string): IjpActionGate[] {
  const caps = ijpCapabilities(viewer);
  const terminal = IJP_TERMINAL_STAGES.includes(state.stage);
  const isApplicant = viewer.employeeId !== null && viewer.employeeId === state.applicantEmployeeId;
  const isManager = viewer.employeeId !== null && viewer.employeeId === state.managerEmployeeId;
  const clearance = managerClearance(state, today);

  const gate = (action: IjpAction, reasons: Array<[boolean, IjpGateReason]>): IjpActionGate => {
    const blocked = reasons.find(([failed]) => failed);
    return { action, allowed: blocked === undefined, reason: blocked ? blocked[1] : "ok" };
  };

  const recruiterChecks: Array<[boolean, IjpGateReason]> = [
    [terminal, "terminal"],
    [!caps.recruit, "needs_recruiter"],
    [isApplicant, "self_decision"],
  ];

  return [
    gate("acknowledge", [
      [terminal, "terminal"],
      [state.managerEmployeeId === null, "no_manager"],
      [state.acknowledgedAt !== null, "already_acknowledged"],
      [isApplicant, "self_decision"],
      [!(caps.acknowledgeAll || (caps.acknowledgeTeam && isManager)), "not_manager"],
    ]),
    gate("advance", [
      ...recruiterChecks,
      [IJP_NEXT_STAGE[state.stage] === undefined, "no_next_stage"],
      [state.stage === "applied" && !clearance.cleared, "awaiting_manager"],
    ]),
    gate("decline", recruiterChecks),
    gate("withdraw", [
      [terminal, "terminal"],
      [!isApplicant, "not_applicant"],
    ]),
    gate("handoff", [
      ...recruiterChecks,
      [state.stage !== "selected", "not_selected"],
      [!clearance.cleared, "awaiting_manager"],
    ]),
  ];
}

/** The stage an allowed action leads to. */
export function stageAfter(action: IjpAction, stage: IjpStage): IjpStage {
  switch (action) {
    case "acknowledge":
      return stage;
    case "advance":
      return IJP_NEXT_STAGE[stage] ?? stage;
    case "decline":
      return "declined";
    case "withdraw":
      return "withdrawn";
    case "handoff":
      return "handed_off";
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}

/** HTTP status for a refused gate: authorization failures are 403, state conflicts 409. */
export function gateStatus(reason: IjpGateReason): 403 | 409 {
  return reason === "needs_recruiter" || reason === "not_manager" || reason === "not_applicant" || reason === "self_decision" ? 403 : 409;
}

export function isStage(value: unknown): value is IjpStage {
  return typeof value === "string" && (IJP_STAGES as readonly string[]).includes(value);
}

/** Reads a stored rules bag without trusting its shape; unusable values become "not applied". */
export function readRules(value: unknown): EligibilityRules {
  const bag = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
  const num = (raw: unknown): number | null => (typeof raw === "number" && Number.isFinite(raw) ? raw : null);
  return { minTenureMonths: num(bag.minTenureMonths), minLastRating: num(bag.minLastRating), managerNoticeDays: num(bag.managerNoticeDays) };
}
