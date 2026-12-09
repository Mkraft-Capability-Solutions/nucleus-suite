/**
 * Response shapes of GET /api/v1/internal-jobs (src/server/modules/internal-mobility/ijp-service.ts). Client code cannot
 * import server modules, so the contract is mirrored here.
 */

export const IM_NS = "components.Workspace.InternalMobility";

export const STAGES = ["applied", "screening", "interview", "selected", "handed_off", "declined", "withdrawn"] as const;
export type Stage = (typeof STAGES)[number];
export const TERMINAL_STAGES: readonly Stage[] = ["handed_off", "declined", "withdrawn"];
export const NEXT_STAGE: Readonly<Partial<Record<Stage, Stage>>> = { applied: "screening", screening: "interview", interview: "selected" };

export type ActionName = "acknowledge" | "advance" | "decline" | "withdraw" | "handoff";
export type GateReason =
  | "ok" | "terminal" | "self_decision" | "not_manager" | "already_acknowledged" | "no_manager"
  | "needs_recruiter" | "awaiting_manager" | "no_next_stage" | "not_selected" | "not_applicant";

export type EligibilityRuleName = "active" | "window" | "not_hiring_manager" | "tenure" | "rating";
export type EligibilityCheck = { rule: EligibilityRuleName; passed: boolean; required: number | string | null; actual: number | string | null };
export type EligibilityRules = { minTenureMonths: number | null; minLastRating: number | null; managerNoticeDays: number | null };

export type InternalPosting = {
  status: "open" | "closed";
  opensOn: string;
  closesOn: string;
  targetLocation: string;
  summary: string | null;
  rules: EligibilityRules;
  postedAt: string | null;
};

export type InternalJob = {
  requisitionId: string;
  code: string | null;
  title: string | null;
  designation: string | null;
  department: string | null;
  positions: number | null;
  hiringManager: string | null;
  posting: InternalPosting;
  applicantCount: number | null;
  myEligibility: { eligible: boolean; checks: EligibilityCheck[] } | null;
  myApplicationId: string | null;
};

export type Clearance = { cleared: boolean; reason: "acknowledged" | "no_manager" | "notice_elapsed" | "awaiting_acknowledgement"; noticeEndsOn: string | null };

export type InternalApplication = {
  id: string;
  version: number;
  requisitionId: string;
  requisitionCode: string | null;
  role: string | null;
  department: string | null;
  targetLocation: string | null;
  applicant: { id: string; code: string | null; name: string | null; designation: string | null; department: string | null };
  manager: { id: string | null; name: string | null };
  stage: Stage;
  appliedOn: string;
  statement: string;
  eligibility: EligibilityCheck[];
  acknowledgement: { at: string; comment: string | null } | null;
  clearance: Clearance;
  history: Array<{ stage: Stage; at: string; note: string | null }>;
  mobilityRequestId: string | null;
  mobilityStatus: string | null;
  updatedAt: string | null;
  isMine: boolean;
  isMyReport: boolean;
  actions: Array<{ action: ActionName; allowed: boolean; reason: GateReason }>;
};

export type Capabilities = { read: boolean; apply: boolean; acknowledgeTeam: boolean; acknowledgeAll: boolean; recruit: boolean; manage: boolean };

export type InternalJobBoard = {
  asOf: string;
  capabilities: Capabilities;
  jobs: InternalJob[];
  postable: Array<{ requisitionId: string; code: string | null; title: string | null; department: string | null; suggestedLocation: string | null }>;
  applications: InternalApplication[];
  viewerEmployeeId: string | null;
};

/** Client mirror of the server's request limits (ijp-rules.ts IJP_LIMITS) for inline validation parity. */
export const LIMITS = { tenureMonthsMax: 600, ratingMax: 10, noticeDaysMax: 180, statementMin: 20, statementMax: 2000, reasonMin: 10, noteMax: 500, summaryMax: 1000, locationMax: 120, planMax: 1000 } as const;
