import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { checkIdempotency, storeIdempotency, type Access } from "@/server/platform/access";
import { HttpError, type ErrorDetail } from "@/server/platform/http";
import { ensureComponent, ensurePayrollScaffold } from "@/server/payroll/service";
import { financialYearLabelOf } from "@/server/payroll/reimbursements";
import { discardFile, fileStore, putVersionFile, sha256Of } from "@/server/storage";
import { compareMinor, sumMinor } from "@/lib/travel-expense/money";
import { advanceCeiling, receiptLimits } from "@/lib/travel-expense/policy";
import { CLAIM_AMOUNT_MAX_MINOR, claimInputSchema, deskActionSchema, travelInputSchema, type DeskActionInput } from "@/lib/travel-expense/schema";
import { DESK_RESOURCE, isDeskAction, PAYROLL_COMPONENT, PENDING_STATUSES, REASON_REQUIRED, type DeskAction, type DeskKind } from "@/lib/travel-expense/workflow";
import type { ClaimView, TravelView } from "@/lib/travel-expense/views";
import { claimTotals, factsOf, storedLines, toClaimView, toLineViews, toTravelView } from "./mappers";
import * as repository from "./repository";
import { decideAction, periodIsOpen, settlementOf, sniffMatchesMime, type DeskDenial } from "./rules";
import { callerOf, fingerprintOf, type DeskCaller } from "./service";

/**
 * Travel & expense desk — commands. Each write is: validate the shared contract → resolve the caller's
 * capabilities → check the record's state and the approver on the server → one guarded transaction that
 * changes the record, appends its event (which also holds the Idempotency-Key), writes the audit row and the
 * outbox event, and — for finance postings — adds the payroll input. A repeated key replays the first result.
 */

type View = TravelView | ClaimView;

function badRequest(error: z.ZodError): HttpError {
  return new HttpError({
    status: 400, code: "BAD_REQUEST", message: "Check the highlighted fields.",
    details: error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })),
  });
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "23505";
}

const DENIAL: Readonly<Record<DeskDenial, { status: number; message: string }>> = {
  ILLEGAL_TRANSITION: { status: 409, message: "This action is not available in the record's current state. Refresh and review it." },
  FORBIDDEN: { status: 403, message: "This action is not permitted for the current role." },
  SEPARATION_OF_DUTIES: { status: 409, message: "You raised this request or it is about you, so a different approver must decide it." },
  DISTINCT_APPROVER_REQUIRED: { status: 409, message: "The finance decision must be taken by someone other than the manager who approved it." },
};

async function viewOf(access: Access, kind: DeskKind, id: string, caller: DeskCaller): Promise<View> {
  const row = await repository.getRecord(access, DESK_RESOURCE[kind], id);
  if (!row) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The record was not found." });
  if (kind === "claim") return toClaimView(row, caller.policy, caller.actor, caller.caps);
  const claims = await repository.linkedClaims(access, [row.id]);
  return toTravelView(row, claimTotals(claims), caller.actor, caller.caps);
}

/** The record id a repeated key already produced, or null; a key reused for another request is refused. */
async function priorResult(access: Access, key: string, fingerprint: string): Promise<string | null> {
  const prior = await repository.findEvent(access, key);
  if (!prior) return null;
  if (prior.fingerprint !== fingerprint || prior.actor_membership_id !== access.context.membershipId) {
    throw new HttpError({ status: 409, code: "IDEMPOTENCY_KEY_REUSED", message: "This request key was used for a different request." });
  }
  return String(prior.response.id);
}

/** Employee states in which nobody can raise a new request (exits are settled through F&F instead). */
const INACTIVE_EMPLOYEE_STATUSES: readonly string[] = ["separated", "terminated", "inactive", "exited", "resigned"];

/** The employee a new record is for: the caller, or (tenant-wide writers only) someone they file for. */
async function resolveRequester(access: Access, caller: DeskCaller, requested: string | undefined) {
  const self = caller.actor.employeeId;
  const target = requested ?? self;
  if (!target) throw new HttpError({ status: 403, code: "EMPLOYEE_LINK_REQUIRED", message: "Link this account to its employee profile before raising requests." });
  if (target !== self ? !caller.caps.writeAll : !(caller.caps.writeSelf || caller.caps.writeAll)) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This action is not permitted for the current role." });
  }
  const employee = await repository.findEmployee(access, target);
  if (!employee) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The employee was not found." });
  if (employee.status && INACTIVE_EMPLOYEE_STATUSES.includes(employee.status.toLowerCase())) {
    throw new HttpError({ status: 422, code: "EMPLOYEE_INACTIVE", message: "Requests can only be raised for an active employee.", details: [{ field: "employeeId", issue: "The employee is not active." }] });
  }
  const currency = employee.currency ?? caller.tenantCurrency;
  if (!currency) throw new HttpError({ status: 422, code: "CURRENCY_UNRESOLVED", message: "The employee's legal entity has no currency configured.", details: [{ field: "employeeId", issue: "Configure the legal entity currency first." }] });
  return { employee, currency };
}

async function actorName(access: Access, caller: DeskCaller): Promise<string | null> {
  if (!caller.actor.employeeId) return null;
  return (await repository.findEmployee(access, caller.actor.employeeId))?.name ?? null;
}

// ---------------------------------------------------------------------------
// Travel requests
// ---------------------------------------------------------------------------

function assertAdvanceWithinPolicy(caller: DeskCaller, estimatedCostMinor: number, advanceMinor: number): void {
  const ceiling = advanceCeiling(caller.policy, estimatedCostMinor);
  if (compareMinor(advanceMinor, ceiling) > 0) {
    throw new HttpError({ status: 422, code: "ADVANCE_ABOVE_POLICY", message: "The advance requested is above what the travel policy allows for this estimate.", details: [{ field: "advanceMinor", issue: `At most ${ceiling} for this estimate.` }] });
  }
}

export async function saveTravel(access: Access, raw: unknown, key: string, requestId: string, existing?: { id: string; version: number }): Promise<View> {
  const parsed = travelInputSchema.safeParse(raw);
  if (!parsed.success) throw badRequest(parsed.error);
  const input = parsed.data;
  const caller = await callerOf(access);
  const fingerprint = fingerprintOf({ op: "travel.save", existing: existing ?? null, input });
  const replay = await priorResult(access, key, fingerprint);
  if (replay) return viewOf(access, "travel", replay, caller);
  const { employee, currency } = await resolveRequester(access, caller, input.employeeId);
  assertAdvanceWithinPolicy(caller, input.estimatedCostMinor, input.advanceMinor);
  const data: Record<string, unknown> = {
    employeeId: employee.id, requestType: input.requestType, purpose: input.purpose, origin: input.origin, destination: input.destination,
    startDate: input.startDate, endDate: input.endDate, transport: input.transport, estimatedCostMinor: input.estimatedCostMinor,
    advanceMinor: input.advanceMinor, contactPhone: input.contactPhone, currency,
    ...(input.accommodation ? { accommodation: input.accommodation } : {}),
  };
  const outbox = { kind: "travel", employeeId: employee.id, action: input.submit ? "submit" : "save" };
  return persist(access, "travel", caller, { existing, key, fingerprint, requestId, submit: input.submit, data, employeeId: employee.id, parentId: null, outbox });
}

// ---------------------------------------------------------------------------
// Expense claims
// ---------------------------------------------------------------------------

type ParsedClaim = z.infer<typeof claimInputSchema>;

async function assertClaimableTrip(access: Access, travelId: string | null, employeeId: string): Promise<void> {
  if (!travelId) return;
  const trip = await repository.getRecord(access, "travel", travelId);
  if (!trip || trip.employee_id !== employeeId || !["approved", "advance_paid"].includes(trip.status)) {
    throw new HttpError({ status: 422, code: "TRAVEL_NOT_CLAIMABLE", message: "Claims can be raised only against the employee's own approved, unsettled trip.", details: [{ field: "travelId", issue: "Choose an approved trip that is not yet settled." }] });
  }
}

async function assertReceiptsBelong(access: Access, lines: ParsedClaim["lines"], employeeId: string): Promise<void> {
  const ids = [...new Set(lines.map((line) => line.receiptDocumentId).filter((id): id is string => Boolean(id)))];
  const found = new Map((await repository.receiptsOwnedBy(access, ids)).map((row) => [row.id, row.employee_id]));
  const details: ErrorDetail[] = [];
  lines.forEach((line, index) => {
    if (line.receiptDocumentId && found.get(line.receiptDocumentId) !== employeeId) details.push({ field: `lines.${index}.receiptDocumentId`, issue: "Upload the receipt again; this file is not on the employee's record." });
  });
  if (details.length > 0) throw new HttpError({ status: 422, code: "RECEIPT_NOT_FOUND", message: "A receipt could not be matched to this employee.", details });
}

/** FRM-PAY-06: a bill is claimed once per claim type per financial year — within this claim and across the tenant. */
async function assertBillsUnique(access: Access, lines: ParsedClaim["lines"], excludeId: string | null): Promise<void> {
  const keyOf = (bill: string, category: string, date: string | null) => `${bill.trim().toUpperCase()}|${category}|${financialYearLabelOf(date) ?? ""}`;
  const details: ErrorDetail[] = [];
  const seen = new Set<string>();
  lines.forEach((line, index) => {
    if (!line.billNumber) return;
    const lineKey = keyOf(line.billNumber, line.category, line.expenseDate);
    if (seen.has(lineKey)) details.push({ field: `lines.${index}.billNumber`, issue: "This bill appears twice in the claim." });
    seen.add(lineKey);
  });
  const bills = [...new Set(lines.map((line) => line.billNumber).filter((bill): bill is string => Boolean(bill)))];
  const used = new Set((await repository.billsInUse(access, bills, excludeId)).map((row) => keyOf(row.bill, row.category, row.expense_date)));
  lines.forEach((line, index) => {
    if (line.billNumber && used.has(keyOf(line.billNumber, line.category, line.expenseDate))) details.push({ field: `lines.${index}.billNumber`, issue: "This bill has already been claimed this financial year." });
  });
  if (details.length > 0) throw new HttpError({ status: 409, code: "DUPLICATE_BILL", message: "A bill on this claim has already been claimed.", details });
}

function policyIssues(caller: DeskCaller, lines: readonly Record<string, unknown>[], currency: string): ErrorDetail[] {
  return toLineViews(lines, caller.policy, currency).flatMap((line, index) => line.issues.map((issue) => ({ field: `lines.${index}`, issue, messageKey: issue })));
}

export async function saveClaim(access: Access, raw: unknown, key: string, requestId: string, existing?: { id: string; version: number }): Promise<View> {
  const parsed = claimInputSchema.safeParse(raw);
  if (!parsed.success) throw badRequest(parsed.error);
  const input = parsed.data;
  const caller = await callerOf(access);
  const fingerprint = fingerprintOf({ op: "claim.save", existing: existing ?? null, input });
  const replay = await priorResult(access, key, fingerprint);
  if (replay) return viewOf(access, "claim", replay, caller);
  const { employee, currency } = await resolveRequester(access, caller, input.employeeId);
  const travelId = input.travelId ?? null;
  await assertClaimableTrip(access, travelId, employee.id);
  await assertReceiptsBelong(access, input.lines, employee.id);
  await assertBillsUnique(access, input.lines, existing?.id ?? null);
  const lines = input.lines.map((line) => Object.fromEntries(Object.entries(line).filter(([, value]) => value !== undefined)));
  if (input.submit) {
    const issues = policyIssues(caller, lines, currency);
    if (issues.length > 0) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "Some lines do not meet the expense policy yet.", details: issues });
  }
  const totalMinor = sumMinor(input.lines.map((line) => line.amountMinor));
  if (totalMinor > CLAIM_AMOUNT_MAX_MINOR) throw new HttpError({ status: 422, code: "CLAIM_TOO_LARGE", message: "Split this claim: its total is above the largest amount one claim may carry.", details: [{ field: "lines", issue: `At most ${CLAIM_AMOUNT_MAX_MINOR}.` }] });
  const largest = [...input.lines].sort((a, b) => compareMinor(b.amountMinor, a.amountMinor))[0];
  const earliest = [...input.lines].map((line) => line.expenseDate).sort()[0];
  const firstWith = <K extends "receiptDocumentId" | "billNumber" | "vendor">(field: K) => input.lines.find((line) => line[field])?.[field];
  const data: Record<string, unknown> = {
    employeeId: employee.id, ...(travelId ? { travelId } : {}), title: input.title, description: input.title,
    expenseDate: earliest, category: largest?.category ?? input.lines[0].category, amountMinor: totalMinor, currency, lines,
    ...(firstWith("receiptDocumentId") ? { receiptDocumentId: firstWith("receiptDocumentId") } : {}),
    ...(firstWith("billNumber") ? { billNumber: firstWith("billNumber") } : {}),
    ...(firstWith("vendor") ? { vendor: firstWith("vendor") } : {}),
  };
  const outbox = { kind: "claim", employeeId: employee.id, amountMinor: totalMinor, currency, action: input.submit ? "submit" : "save" };
  return persist(access, "claim", caller, { existing, key, fingerprint, requestId, submit: input.submit, data, employeeId: employee.id, parentId: travelId, outbox });
}

/** Insert a new record, or replace a draft/returned one (requester only), optionally submitting it. */
async function persist(access: Access, kind: DeskKind, caller: DeskCaller, args: {
  existing?: { id: string; version: number }; key: string; fingerprint: string; requestId: string; submit: boolean;
  data: Record<string, unknown>; employeeId: string; parentId: string | null; outbox: Record<string, unknown>;
}): Promise<View> {
  const resource = DESK_RESOURCE[kind];
  try {
    if (!args.existing) {
      const id = randomUUID();
      await repository.insertRecord(access, {
        resource, id, action: args.submit ? "submit" : "create", reason: args.submit ? "Submitted for approval" : "Saved as draft",
        key: args.key, fingerprint: args.fingerprint, requestId: args.requestId, eventType: `travel_expense.${kind}.${args.submit ? "submitted" : "drafted"}`,
        outboxPayload: { ...args.outbox, id }, employeeId: args.employeeId, parentId: args.parentId, status: args.submit ? "submitted" : "draft", data: args.data,
      });
      return viewOf(access, kind, id, caller);
    }
    const row = await repository.getRecord(access, resource, args.existing.id);
    if (!row) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The record was not found." });
    const decision = decideAction(kind, "submit", factsOf(row), caller.actor, caller.caps);
    if (decision.allowed === false) {
      const denial = DENIAL[decision.reason];
      throw new HttpError({ status: denial.status, code: decision.reason, message: denial.message });
    }
    if (row.version !== args.existing.version) throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "The record changed since it was read. Refresh and retry." });
    if (row.employee_id !== args.employeeId) throw new HttpError({ status: 422, code: "EMPLOYEE_IMMUTABLE", message: "A request cannot be moved to another employee; cancel it and raise a new one.", details: [{ field: "employeeId", issue: "Keep the original employee." }] });
    const changed = await repository.applyTransition(access, {
      resource, id: row.id, action: args.submit ? "submit" : "edit", reason: args.submit ? "Resubmitted for approval" : "Draft updated",
      key: args.key, fingerprint: args.fingerprint, requestId: args.requestId, eventType: `travel_expense.${kind}.${args.submit ? "submitted" : "edited"}`,
      outboxPayload: { ...args.outbox, id: row.id }, version: row.version, from: [row.status], to: args.submit ? "submitted" : row.status,
      // A resubmission starts the chain again: earlier decisions do not carry over to changed figures.
      patch: {}, replaceData: args.data, before: { status: row.status, version: row.version }, posting: null,
    });
    if (!changed) throw new HttpError({ status: 409, code: "WORKFLOW_CONFLICT", message: "The record changed since it was read. Refresh and retry." });
    return viewOf(access, kind, row.id, caller);
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const replay = await priorResult(access, args.key, args.fingerprint);
    if (!replay) throw error;
    return viewOf(access, kind, replay, caller);
  }
}

// ---------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------

function canSee(caller: DeskCaller, row: repository.RecordRow): boolean {
  const { actor, caps } = caller;
  if (caps.readAll || caps.approveAll) return true;
  if (actor.employeeId && row.employee_id === actor.employeeId) return true;
  if (row.created_by_membership_id === actor.membershipId) return true;
  return (caps.readTeam || caps.approveTeam) && actor.employeeId !== null && row.employee_manager_id === actor.employeeId;
}

function requireField<T>(value: T | undefined, field: keyof DeskActionInput, issue: string): T {
  if (value === undefined) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "A required action detail is missing.", details: [{ field, issue }] });
  return value;
}

async function openPeriod(access: Access, period: string): Promise<string> {
  if (!periodIsOpen(await repository.payrollRunStatuses(access, period))) {
    throw new HttpError({ status: 409, code: "PAYROLL_PERIOD_CLOSED", message: "That payroll period is already approved or finalized. Choose the next open period.", details: [{ field: "period", issue: "Pick an open period." }] });
  }
  return (await ensurePayrollScaffold(access, period)).payPeriodId;
}

export async function actOn(access: Access, kind: DeskKind, id: string, action: string, version: number, raw: unknown, key: string, requestId: string): Promise<View> {
  if (!isDeskAction(kind, action)) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "This action is not available." });
  const parsed = deskActionSchema.safeParse(raw ?? {});
  if (!parsed.success) throw badRequest(parsed.error);
  const input = parsed.data;
  const caller = await callerOf(access);
  const fingerprint = fingerprintOf({ op: `${kind}.${action}`, id, version, input });
  const replay = await priorResult(access, key, fingerprint);
  if (replay) return viewOf(access, kind, replay, caller);

  const resource = DESK_RESOURCE[kind];
  const row = await repository.getRecord(access, resource, id);
  if (!row || !canSee(caller, row)) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The record was not found." });
  const decision = decideAction(kind, action as DeskAction, factsOf(row), caller.actor, caller.caps);
  if (decision.allowed === false) {
    const denial = DENIAL[decision.reason];
    throw new HttpError({ status: denial.status, code: decision.reason, message: denial.message });
  }
  if (row.version !== version) throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "The record changed since it was read. Refresh and retry." });
  if (REASON_REQUIRED.includes(action as DeskAction)) requireField(input.reason, "reason", "Say why, so the requester can act on it.");

  const now = new Date().toISOString();
  const stampOf = async () => ({ membershipId: access.context.membershipId, byName: await actorName(access, caller), at: now, comment: input.reason ?? null, actingAs: decision.actingAs });
  const approvals = (row.data.approvals && typeof row.data.approvals === "object" ? row.data.approvals : {}) as Record<string, unknown>;
  const currency = String(row.data.currency ?? row.entity_currency ?? "");
  let patch: Record<string, unknown> = {};
  let posting: repository.PayrollPosting | null = null;
  const employeeId = row.employee_id;

  switch (action as DeskAction) {
    case "submit": {
      if (kind === "claim") {
        await assertClaimableTrip(access, row.parent_id, employeeId ?? "");
        const issues = policyIssues(caller, storedLines(row.data), currency);
        if (issues.length > 0) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "Some lines do not meet the expense policy yet.", details: issues });
      } else {
        assertAdvanceWithinPolicy(caller, Number(row.data.estimatedCostMinor ?? 0), Number(row.data.advanceMinor ?? 0));
      }
      patch = { approvals: {} };
      break;
    }
    case "approve":
      patch = { approvals: { ...approvals, manager: await stampOf() } };
      break;
    case "financeApprove": {
      if (kind === "claim") {
        const claimed = Number(row.data.amountMinor ?? 0);
        const passed = input.approvedAmountMinor ?? claimed;
        if (compareMinor(passed, claimed) > 0) {
          throw new HttpError({ status: 422, code: "PASSED_EXCEEDS_CLAIMED", message: "The amount passed cannot exceed the amount claimed.", details: [{ field: "approvedAmountMinor", issue: `At most ${claimed}.` }] });
        }
        patch.approvedAmountMinor = passed;
      }
      patch.approvals = { ...approvals, finance: await stampOf() };
      break;
    }
    case "return":
      patch = { approvals: {}, lastReturn: await stampOf() };
      break;
    case "reject":
      patch = { rejection: await stampOf() };
      break;
    case "cancel":
      patch = { cancellation: await stampOf() };
      break;
    case "disburseAdvance": {
      const advanceMinor = Number(row.data.advanceMinor ?? 0);
      if (advanceMinor <= 0) throw new HttpError({ status: 409, code: "NO_ADVANCE_REQUESTED", message: "This trip has no advance to disburse." });
      const reference = requireField(input.paymentReference, "paymentReference", "Enter the payment reference of the transfer.");
      patch = { advance: { paidMinor: advanceMinor, paymentReference: reference, paidAt: now, paidByMembershipId: access.context.membershipId } };
      break;
    }
    case "settle": {
      const claims = await repository.linkedClaims(access, [row.id]);
      if (claims.some((claim) => PENDING_STATUSES.includes(claim.status))) {
        throw new HttpError({ status: 409, code: "SETTLEMENT_CLAIMS_PENDING", message: "Decide the trip's pending claims before settling it." });
      }
      const advance = (row.data.advance && typeof row.data.advance === "object" ? row.data.advance : {}) as Record<string, unknown>;
      const advancePaid = row.status === "advance_paid" ? Number(advance.paidMinor ?? 0) : 0;
      const settlement = settlementOf(advancePaid, claimTotals(claims).passedMinor);
      let period: string | null = null;
      if (settlement.recoveryMinor > 0 && employeeId) {
        period = requireField(input.period, "period", "Choose the payroll period the advance is recovered in.");
        const payPeriodId = await openPeriod(access, period);
        posting = {
          employeeId, payPeriodId, payComponentId: await ensureComponent(access, PAYROLL_COMPONENT.advanceRecovery, "deduction"),
          component: PAYROLL_COMPONENT.advanceRecovery, amountMinor: settlement.recoveryMinor, sourceId: row.id, note: "Travel advance recovered at trip settlement",
        };
      }
      patch = { settlement: { ...settlement, period, at: now, byName: await actorName(access, caller) } };
      break;
    }
    case "schedulePayroll": {
      if (!employeeId) throw new HttpError({ status: 409, code: "WORKFLOW_CONFLICT", message: "This claim has no employee to pay." });
      const period = requireField(input.period, "period", "Choose the payroll period that pays this claim.");
      const payPeriodId = await openPeriod(access, period);
      const amountMinor = Number(row.data.approvedAmountMinor ?? row.data.amountMinor ?? 0);
      posting = {
        employeeId, payPeriodId, payComponentId: await ensureComponent(access, PAYROLL_COMPONENT.reimbursement, "earning"),
        component: PAYROLL_COMPONENT.reimbursement, amountMinor, sourceId: row.id, note: "Approved expense claim reimbursed through payroll",
      };
      patch = { payroll: { period, payPeriodId, scheduledAt: now } };
      break;
    }
    case "reimburse": {
      const reference = requireField(input.paymentReference, "paymentReference", "Enter the payment or payroll run reference.");
      patch = { payment: { reference, paidAt: now, via: row.status === "payroll_scheduled" ? "payroll" : "direct" } };
      break;
    }
  }

  try {
    const changed = await repository.applyTransition(access, {
      resource, id: row.id, action, reason: input.reason ?? action, key, fingerprint, requestId,
      eventType: `travel_expense.${kind}.${action}`,
      outboxPayload: { kind, id: row.id, action, from: row.status, to: decision.to, employeeId },
      version: row.version, from: [row.status], to: decision.to, patch, replaceData: null, before: { status: row.status, version: row.version }, posting,
    });
    if (!changed) throw new HttpError({ status: 409, code: "WORKFLOW_CONFLICT", message: "The record changed since it was read. Refresh and retry." });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const again = await priorResult(access, key, fingerprint);
    if (!again) throw error;
  }
  return viewOf(access, kind, row.id, caller);
}

// ---------------------------------------------------------------------------
// Receipts
// ---------------------------------------------------------------------------

export const receiptUploadSchema = z.object({
  employeeId: z.guid().optional(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(3).max(100),
  contentBase64: z.string().min(4),
}).strict();

export const RECEIPT_DOCUMENT_TYPE = { code: "EXPENSE_RECEIPT", name: "Expense receipt" } as const;

export async function uploadReceipt(access: Access, raw: unknown, key: string, requestId: string): Promise<{ id: string; fileName: string; mimeType: string; sizeBytes: number; replayed: boolean }> {
  const parsed = receiptUploadSchema.safeParse(raw);
  if (!parsed.success) throw badRequest(parsed.error);
  const input = parsed.data;
  const caller = await callerOf(access);
  const { employee } = await resolveRequester(access, caller, input.employeeId);
  const limits = receiptLimits(caller.policy);
  if (!limits.mimeTypes.includes(input.mimeType)) {
    throw new HttpError({ status: 415, code: "UNSUPPORTED_MEDIA_TYPE", message: "This file type cannot be attached as a receipt.", details: [{ field: "mimeType", issue: limits.mimeTypes.join(", ") }] });
  }
  const bytes = new Uint8Array(Buffer.from(input.contentBase64, "base64"));
  if (bytes.length === 0 || bytes.length > limits.maxBytes) {
    throw new HttpError({ status: 413, code: "PAYLOAD_TOO_LARGE", message: "The receipt is empty or larger than allowed.", details: [{ field: "contentBase64", issue: `At most ${limits.maxBytes} bytes.`, limit: limits.maxBytes, used: bytes.length }] });
  }
  if (!sniffMatchesMime(bytes, input.mimeType)) {
    throw new HttpError({ status: 422, code: "FILE_TYPE_MISMATCH", message: "The file's contents do not match its type.", details: [{ field: "mimeType", issue: "Upload the original PDF or image." }] });
  }
  const sha256 = sha256Of(bytes);
  const fingerprint = fingerprintOf({ op: "receipt", employeeId: employee.id, mime: input.mimeType, sha256 });
  const prior = await checkIdempotency(access, "travel_expense.receipt", key, fingerprint);
  if (prior.outcome === "conflict") throw new HttpError({ status: 409, code: "IDEMPOTENCY_KEY_REUSED", message: "This request key was used for a different request." });
  if (prior.outcome === "replay" && prior.responseLocator) return { id: prior.responseLocator, fileName: input.fileName, mimeType: input.mimeType, sizeBytes: bytes.length, replayed: true };
  const documentId = randomUUID();
  const versionId = randomUUID();
  const store = fileStore();
  const stored = await putVersionFile(store, { tenantId: access.tenantId, documentId, versionId }, bytes, input.mimeType);
  try {
    await repository.insertReceipt(access, {
      documentId, versionId, employeeId: employee.id, title: input.fileName, mime: input.mimeType, stored, sha256, sizeBytes: bytes.length,
      requestId, documentTypeCode: RECEIPT_DOCUMENT_TYPE.code, documentTypeName: RECEIPT_DOCUMENT_TYPE.name,
    });
  } catch (error) {
    await discardFile(store, access.tenantId, stored);
    throw error;
  }
  await storeIdempotency(access, "travel_expense.receipt", key, fingerprint, 201, documentId);
  return { id: documentId, fileName: input.fileName, mimeType: input.mimeType, sizeBytes: bytes.length, replayed: false };
}
