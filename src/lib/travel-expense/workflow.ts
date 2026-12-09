/**
 * Travel-on-duty and expense-claim state machines (one definition, read by the server desk, the
 * operational catalog and the screens). Both run requester → reporting manager → finance; finance
 * then moves the money: a travel advance is disbursed and later settled against the trip's claims,
 * and an approved claim is scheduled into a payroll period (a payroll input) or paid off-cycle.
 *
 * Illegal transitions are refused with a domain error by the server; nothing here silently no-ops.
 */

export const DESK_KINDS = ["travel", "claim"] as const;
export type DeskKind = (typeof DESK_KINDS)[number];

/** Storage resource in `hrms_operation_records` for each desk kind (the existing operational records). */
export const DESK_RESOURCE: Readonly<Record<DeskKind, "travel" | "expenses">> = { travel: "travel", claim: "expenses" };

/** Who acts at a step. `manager` = the requester's reporting manager; `finance` = a tenant-wide approver. */
export type DeskStage = "requester" | "manager" | "finance";

export const TRAVEL_STATUSES = ["draft", "submitted", "manager_approved", "approved", "advance_paid", "settled", "completed", "returned", "rejected", "cancelled"] as const;
export type TravelStatus = (typeof TRAVEL_STATUSES)[number];

export const CLAIM_STATUSES = ["draft", "submitted", "manager_approved", "approved", "payroll_scheduled", "reimbursed", "returned", "rejected", "cancelled"] as const;
export type ClaimStatus = (typeof CLAIM_STATUSES)[number];

export const TRAVEL_ACTIONS = ["submit", "cancel", "approve", "financeApprove", "return", "reject", "disburseAdvance", "settle"] as const;
export type TravelAction = (typeof TRAVEL_ACTIONS)[number];

export const CLAIM_ACTIONS = ["submit", "cancel", "approve", "financeApprove", "return", "reject", "schedulePayroll", "reimburse"] as const;
export type ClaimAction = (typeof CLAIM_ACTIONS)[number];

export type DeskAction = TravelAction | ClaimAction;

/** One allowed edge: from which states, to which state, at which stage. `to: null` keeps the state. */
export type DeskTransition = { from: readonly string[]; to: string; stage: DeskStage };

/** Decision actions whose stage depends on where the record is: a return at `submitted` is the manager's. */
const STAGE_BY_STATUS: Readonly<Record<string, DeskStage>> = { submitted: "manager", manager_approved: "finance" };

const SHARED = {
  submit: { from: ["draft", "returned"], to: "submitted", stage: "requester" },
  cancel: { from: ["draft", "returned", "submitted"], to: "cancelled", stage: "requester" },
  approve: { from: ["submitted"], to: "manager_approved", stage: "manager" },
  financeApprove: { from: ["manager_approved"], to: "approved", stage: "finance" },
  return: { from: ["submitted", "manager_approved"], to: "returned", stage: "manager" },
  reject: { from: ["submitted", "manager_approved"], to: "rejected", stage: "manager" },
} as const satisfies Record<string, DeskTransition>;

export const TRAVEL_TRANSITIONS: Readonly<Record<TravelAction, DeskTransition>> = {
  ...SHARED,
  disburseAdvance: { from: ["approved"], to: "advance_paid", stage: "finance" },
  settle: { from: ["approved", "advance_paid"], to: "settled", stage: "finance" },
};

export const CLAIM_TRANSITIONS: Readonly<Record<ClaimAction, DeskTransition>> = {
  ...SHARED,
  schedulePayroll: { from: ["approved"], to: "payroll_scheduled", stage: "finance" },
  reimburse: { from: ["approved", "payroll_scheduled"], to: "reimbursed", stage: "finance" },
};

export function transitionsOf(kind: DeskKind): Readonly<Record<string, DeskTransition>> {
  return kind === "travel" ? TRAVEL_TRANSITIONS : CLAIM_TRANSITIONS;
}

export function isDeskAction(kind: DeskKind, action: string): action is DeskAction {
  return Object.hasOwn(transitionsOf(kind), action);
}

/** The stage that owns `action` when the record is in `status` (return/reject follow the record). */
export function stageFor(kind: DeskKind, action: DeskAction, status: string): DeskStage {
  const transition = transitionsOf(kind)[action];
  if (!transition) throw new Error(`Unknown ${kind} action ${action}.`);
  if ((action === "return" || action === "reject") && STAGE_BY_STATUS[status]) return STAGE_BY_STATUS[status];
  return transition.stage;
}

/** The state `action` moves a record in `status` to, or null when the edge does not exist. */
export function nextStatus(kind: DeskKind, action: DeskAction, status: string): string | null {
  const transition = transitionsOf(kind)[action];
  return transition && transition.from.includes(status) ? transition.to : null;
}

/** Actions whose edge exists from `status` (before authorization; the server narrows to the caller). */
export function edgesFrom(kind: DeskKind, status: string): DeskAction[] {
  return Object.entries(transitionsOf(kind)).filter(([, transition]) => transition.from.includes(status)).map(([action]) => action as DeskAction);
}

/** States in which the request is still with someone for a decision. */
export const PENDING_STATUSES: readonly string[] = ["submitted", "manager_approved"];

/** States that end a record's life; nothing moves out of them. */
export const CLOSED_STATUSES: readonly string[] = ["settled", "completed", "reimbursed", "rejected", "cancelled"];

/** Actions that take a decision on someone else's request and so must leave a reason. */
export const REASON_REQUIRED: readonly DeskAction[] = ["return", "reject"];

/** Claim states that count against a trip's settlement (passed money). */
export const CLAIM_PASSED_STATUSES: readonly string[] = ["approved", "payroll_scheduled", "reimbursed"];

/** Payroll-input component codes the desk writes (earning for a reimbursement, deduction for an advance recovery). */
export const PAYROLL_COMPONENT = { reimbursement: "reimbursement", advanceRecovery: "travel_advance_recovery" } as const;
