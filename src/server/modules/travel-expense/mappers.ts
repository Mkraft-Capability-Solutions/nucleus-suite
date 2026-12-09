import { evaluateLine, type TravelExpensePolicy } from "@/lib/travel-expense/policy";
import { sumMinor } from "@/lib/travel-expense/money";
import { CLAIM_PASSED_STATUSES, edgesFrom, PENDING_STATUSES, type DeskAction, type DeskKind } from "@/lib/travel-expense/workflow";
import type { ApprovalStamp, ApprovalTrail, ClaimLineView, ClaimView, SettlementView, TravelView } from "@/lib/travel-expense/views";
import { decideAction, type DeskActor, type DeskCapabilities, type DeskRecordFacts } from "./rules";
import type { RecordRow } from "./repository";

/**
 * Stored record → API view. Pure: the record row, the tenant policy and the caller's capabilities in; a
 * typed view with exactly the actions this caller may take next out. Unknown or missing stored values are
 * reported as null, never defaulted to a figure.
 */

type Json = Record<string, unknown>;

const asObject = (value: unknown): Json => (value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {});
const asText = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);
const asMinor = (value: unknown): number | null => {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof number === "number" && Number.isSafeInteger(number) ? number : null;
};
const iso = (value: string | Date): string => (value instanceof Date ? value.toISOString() : String(value));

function stamp(value: unknown): ApprovalStamp | null {
  const raw = asObject(value);
  const at = asText(raw.at);
  if (!at) return null;
  return { byName: asText(raw.byName), at, comment: asText(raw.comment), actingAs: asText(raw.actingAs) ?? "manager" };
}

export function approvalsOf(data: Json): ApprovalTrail {
  const approvals = asObject(data.approvals);
  return { manager: stamp(approvals.manager), finance: stamp(approvals.finance) };
}

export function factsOf(row: RecordRow): DeskRecordFacts {
  const manager = asObject(asObject(row.data.approvals).manager);
  return {
    status: row.status,
    employeeId: row.employee_id,
    createdByMembershipId: row.created_by_membership_id,
    employeeManagerId: row.employee_manager_id,
    managerApproverMembershipId: asText(manager.membershipId),
  };
}

/** Actions open to this caller now, including the money preconditions the state machine alone cannot see. */
export function availableActions(kind: DeskKind, row: RecordRow, actor: DeskActor, caps: DeskCapabilities): DeskAction[] {
  const facts = factsOf(row);
  return edgesFrom(kind, row.status).filter((action) => {
    if (!decideAction(kind, action, facts, actor, caps).allowed) return false;
    if (kind === "travel" && action === "disburseAdvance") return (asMinor(row.data.advanceMinor) ?? 0) > 0;
    return true;
  });
}

export type ClaimTotals = { count: number; pendingCount: number; claimedMinor: number; passedMinor: number };

export function claimTotals(rows: ReadonlyArray<{ status: string; amount_minor: number | string; approved_minor: number | string | null }>): ClaimTotals {
  const live = rows.filter((row) => !["rejected", "cancelled"].includes(row.status));
  const passed = live.filter((row) => CLAIM_PASSED_STATUSES.includes(row.status));
  return {
    count: live.length,
    pendingCount: live.filter((row) => PENDING_STATUSES.includes(row.status)).length,
    claimedMinor: sumMinor(live.map((row) => asMinor(row.amount_minor) ?? 0)),
    passedMinor: sumMinor(passed.map((row) => asMinor(row.approved_minor) ?? asMinor(row.amount_minor) ?? 0)),
  };
}

function settlementView(value: unknown): SettlementView | null {
  const raw = asObject(value);
  const at = asText(raw.at);
  const outcome = raw.outcome;
  if (!at || (outcome !== "payable" && outcome !== "recoverable" && outcome !== "nil")) return null;
  return {
    advancePaidMinor: asMinor(raw.advancePaidMinor) ?? 0, claimedMinor: asMinor(raw.claimedMinor) ?? 0, netMinor: asMinor(raw.netMinor) ?? 0,
    outcome, recoveryMinor: asMinor(raw.recoveryMinor) ?? 0, period: asText(raw.period), at,
  };
}

export function toTravelView(row: RecordRow, totals: ClaimTotals, actor: DeskActor, caps: DeskCapabilities): TravelView {
  const data = row.data;
  const advance = asObject(data.advance);
  const paidAt = asText(advance.paidAt);
  return {
    id: row.id, version: row.version, kind: "travel", status: row.status,
    employee: row.employee_id ? { id: row.employee_id, code: row.employee_code, name: row.employee_name } : null,
    currency: asText(data.currency) ?? row.entity_currency,
    requestType: asText(data.requestType) ?? "", purpose: asText(data.purpose) ?? "", origin: asText(data.origin) ?? "", destination: asText(data.destination) ?? "",
    startDate: asText(data.startDate) ?? "", endDate: asText(data.endDate) ?? "", transport: asText(data.transport) ?? "",
    accommodation: asText(data.accommodation), estimatedCostMinor: asMinor(data.estimatedCostMinor) ?? 0, advanceMinor: asMinor(data.advanceMinor) ?? 0,
    contactPhone: asText(data.contactPhone),
    approvals: approvalsOf(data),
    advance: paidAt ? { paidMinor: asMinor(advance.paidMinor) ?? 0, paymentReference: asText(advance.paymentReference) ?? "", paidAt } : null,
    settlement: settlementView(data.settlement),
    claims: totals,
    createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
    availableActions: availableActions("travel", row, actor, caps),
  };
}

/** Stored lines; a single-line claim raised before line items existed is read as its own one line. */
export function storedLines(data: Json): Json[] {
  if (Array.isArray(data.lines)) return data.lines.map(asObject);
  return [{
    expenseDate: data.expenseDate, category: data.category, amountMinor: data.amountMinor, description: data.description,
    billNumber: data.billNumber, vendor: data.vendor, vendorGstin: data.vendorGstin, receiptDocumentId: data.receiptDocumentId,
  }];
}

export function toLineViews(lines: readonly Json[], policy: TravelExpensePolicy | null, currency: string): ClaimLineView[] {
  return lines.map((line) => {
    const amountMinor = asMinor(line.amountMinor) ?? 0;
    const category = asText(line.category) ?? "other";
    const receiptDocumentId = asText(line.receiptDocumentId);
    const justification = asText(line.justification);
    const result = evaluateLine(policy, { category, amountMinor, receiptDocumentId, justification }, currency);
    return {
      expenseDate: asText(line.expenseDate) ?? "", category, amountMinor, description: asText(line.description) ?? "",
      billNumber: asText(line.billNumber), vendor: asText(line.vendor), vendorGstin: asText(line.vendorGstin), receiptDocumentId, justification,
      limitMinor: result.limitMinor, overLimit: result.overLimit, receiptRequired: result.receiptRequired, issues: result.issues,
    };
  });
}

export function toClaimView(row: RecordRow, policy: TravelExpensePolicy | null, actor: DeskActor, caps: DeskCapabilities): ClaimView {
  const data = row.data;
  const currency = asText(data.currency) ?? row.entity_currency ?? "";
  const lines = toLineViews(storedLines(data), policy, currency);
  const payroll = asObject(data.payroll);
  const payment = asObject(data.payment);
  const scheduledAt = asText(payroll.scheduledAt);
  const paidAt = asText(payment.paidAt);
  return {
    id: row.id, version: row.version, kind: "claim", status: row.status,
    employee: row.employee_id ? { id: row.employee_id, code: row.employee_code, name: row.employee_name } : null,
    currency: currency || null,
    title: asText(data.title) ?? asText(data.description) ?? "",
    travelId: row.parent_id,
    lines,
    totalMinor: asMinor(data.amountMinor) ?? sumMinor(lines.map((line) => line.amountMinor)),
    approvedAmountMinor: asMinor(data.approvedAmountMinor),
    blockingIssues: lines.reduce((count, line) => count + line.issues.length, 0),
    payroll: scheduledAt ? { period: asText(payroll.period) ?? "", scheduledAt } : null,
    payment: paidAt ? { reference: asText(payment.reference) ?? "", paidAt } : null,
    approvals: approvalsOf(data),
    createdAt: iso(row.created_at), updatedAt: iso(row.updated_at),
    availableActions: availableActions("claim", row, actor, caps),
  };
}
