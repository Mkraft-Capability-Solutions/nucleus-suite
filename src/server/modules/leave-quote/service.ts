import "server-only";

import { WORK_WEEKS, type WorkWeek } from "@/server/access/tenant-profile";
import { availableAfterReservations, BALANCE_CHECKED_TYPES } from "@/server/leave/request-guards";
import { assertMayActFor, resolveEmployee } from "@/server/leave/workspace";
import { enforce, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { balanceVerdict, quotePolicy } from "./policy";
import { readQuoteFacts, readUpcomingHolidays } from "./repository";
import { computeLeaveDays, DayRulesViolation, isoDayNumber, localIsoDate, type HalfDaySession, type QuoteDay, type SandwichRule } from "./rules";
import type { LeaveQuoteQuery, UpcomingHolidaysQuery } from "./schema";

/**
 * Leave quote: what a request would charge before it is submitted — the dates that count, the balance before and
 * after, overlapping requests and the leave type's rules — so the apply form shows the outcome instead of asking
 * the person to work out weekly offs and holidays. Read-only; submission re-checks everything on the server.
 */

/** block = the server will refuse it; warn = allowed, the approver sees it; info = good to know. */
export type QuoteIssueSeverity = "block" | "warn" | "info";

export type QuoteIssueCode =
  | "work_week_not_configured"
  | "no_working_days"
  | "insufficient_balance"
  | "negative_balance_allowed"
  | "overlap"
  | "half_day_not_allowed"
  | "below_min_days"
  | "above_max_days"
  | "advance_notice"
  | "backdate_limit"
  | "document_required"
  | "sandwich_applied"
  | "manual_days";

export type QuoteIssue = { code: QuoteIssueCode; severity: QuoteIssueSeverity; params: Record<string, number | string> };

export type LeaveQuote = {
  employeeId: string;
  leaveType: string;
  startsOn: string;
  endsOn: string;
  halfDaySession: HalfDaySession | null;
  calendarDays: number;
  /** Days the calendar charges: working days plus any days the sandwich rule bridges. */
  chargeableDays: number;
  /** Days the request would debit: the person's own figure when they entered one, otherwise `chargeableDays`. */
  requestedDays: number;
  sandwichedDays: number;
  restDays: number;
  holidayDays: number;
  workWeek: WorkWeek | null;
  sandwichRule: SandwichRule;
  days: QuoteDay[];
  balance: { tracked: boolean; available: number | null; after: number | null };
  overlaps: Array<{ id: string; leaveType: string; startsOn: string; endsOn: string; status: string }>;
  policy: { code: string | null; allowHalfDay: boolean; reasonMandatory: boolean; documentAfterDays: number | null };
  issues: QuoteIssue[];
};

const workWeekOf = (value: string | null): WorkWeek | null =>
  value && (WORK_WEEKS as readonly string[]).includes(value) ? (value as WorkWeek) : null;

export async function quoteLeave(access: Access, query: LeaveQuoteQuery, now: Date = new Date()): Promise<LeaveQuote> {
  enforce(access.context, "leave.read", { tenantId: access.tenantId });
  const employee = await resolveEmployee(access, query.employeeId);
  assertMayActFor(access, employee.id);
  const halfDaySession = query.halfDaySession ?? null;

  const facts = await readQuoteFacts(access, employee.id, query.leaveType, query.startsOn, query.endsOn);
  const policy = quotePolicy(facts.policy?.configuration ?? {});
  const workWeek = workWeekOf(facts.workWeek);

  let computed;
  try {
    computed = computeLeaveDays({ startsOn: query.startsOn, endsOn: query.endsOn, workWeek, holidays: facts.holidays, sandwichRule: policy.sandwichRule, halfDaySession });
  } catch (error) {
    if (!(error instanceof DayRulesViolation)) throw error;
    const field = error.reason === "half_day_single_date" ? "halfDaySession" : error.reason === "invalid_date" ? "startsOn" : "endsOn";
    throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "The leave dates cannot be quoted.", details: [{ field, issue: error.reason }] });
  }

  const issues: QuoteIssue[] = [];
  const add = (code: QuoteIssueCode, severity: QuoteIssueSeverity, params: Record<string, number | string> = {}) => issues.push({ code, severity, params });

  // SCR-030 lets the applicant state the days to debit; every check below uses that figure, as the submit check does.
  const requestedDays = query.days ?? computed.chargeableDays;
  if (!workWeek) add("work_week_not_configured", "warn");
  if (requestedDays <= 0) add("no_working_days", "block");
  if (query.days !== undefined && query.days !== computed.chargeableDays) add("manual_days", "info", { days: computed.chargeableDays });
  if (facts.overlaps.length > 0) {
    const first = facts.overlaps[0];
    add("overlap", "block", { startsOn: first?.starts_on ?? "", endsOn: first?.ends_on ?? "" });
  }
  if (halfDaySession && policy.allowHalfDay === false) add("half_day_not_allowed", "block");
  if (policy.minDays !== null && requestedDays > 0 && requestedDays < policy.minDays) add("below_min_days", "block", { days: policy.minDays });
  if (policy.maxDays !== null && requestedDays > policy.maxDays) add("above_max_days", "block", { days: policy.maxDays });

  const today = localIsoDate(now, facts.timezone);
  const todayNumber = isoDayNumber(today);
  const startNumber = isoDayNumber(query.startsOn);
  if (todayNumber !== null && startNumber !== null) {
    if (policy.advanceNoticeDays !== null && policy.advanceNoticeDays > 0 && startNumber >= todayNumber && startNumber - todayNumber < policy.advanceNoticeDays) {
      add("advance_notice", "warn", { days: policy.advanceNoticeDays });
    }
    if (policy.backdateDays !== null && startNumber < todayNumber && todayNumber - startNumber > policy.backdateDays) {
      add("backdate_limit", "warn", { days: policy.backdateDays });
    }
  }
  if (policy.documentAfterDays !== null && requestedDays > policy.documentAfterDays) add("document_required", "info", { days: policy.documentAfterDays });
  if (computed.sandwichedDays > 0) add("sandwich_applied", "info", { days: computed.sandwichedDays });

  const tracked = BALANCE_CHECKED_TYPES.has(query.leaveType);
  const available = tracked ? availableAfterReservations(facts.ledger, facts.pendingDays) : null;
  const verdict = available === null ? null : balanceVerdict(available, requestedDays, policy);
  if (verdict?.verdict === "insufficient") add("insufficient_balance", "block", { available: Math.max(available ?? 0, 0) });
  if (verdict?.verdict === "negative_allowed") add("negative_balance_allowed", "warn", { available: Math.max(available ?? 0, 0) });
  const after = verdict?.after ?? null;

  return {
    employeeId: employee.id,
    leaveType: query.leaveType,
    startsOn: query.startsOn,
    endsOn: query.endsOn,
    halfDaySession,
    calendarDays: computed.calendarDays,
    chargeableDays: computed.chargeableDays,
    requestedDays,
    sandwichedDays: computed.sandwichedDays,
    restDays: computed.restDays,
    holidayDays: computed.holidayDays,
    workWeek,
    sandwichRule: policy.sandwichRule,
    days: computed.days,
    balance: { tracked, available, after },
    overlaps: facts.overlaps.map((row) => ({ id: row.id, leaveType: row.leave_type, startsOn: row.starts_on, endsOn: row.ends_on, status: row.status })),
    policy: { code: facts.policy?.code ?? null, allowHalfDay: policy.allowHalfDay !== false, reasonMandatory: policy.reasonMandatory, documentAfterDays: policy.documentAfterDays },
    issues,
  };
}

/** How far ahead, and how many, upcoming holidays the apply form lists. */
export const UPCOMING_HOLIDAY_WINDOW_DAYS = 120;
export const UPCOMING_HOLIDAY_LIMIT = 6;

const DAY_MS = 86_400_000;

/** The next holidays observed at the employee's location, so the person can plan leave around them. */
export async function upcomingHolidays(access: Access, query: UpcomingHolidaysQuery): Promise<Array<{ date: string; name: string }>> {
  enforce(access.context, "leave.read", { tenantId: access.tenantId });
  const employee = await resolveEmployee(access, query.employeeId);
  assertMayActFor(access, employee.id);
  const to = new Date(Date.parse(`${query.from}T00:00:00Z`) + UPCOMING_HOLIDAY_WINDOW_DAYS * DAY_MS).toISOString().slice(0, 10);
  return readUpcomingHolidays(access, employee.id, query.from, to, UPCOMING_HOLIDAY_LIMIT);
}
