"use client";

import { useEffect, useState } from "react";
import { useLeaveResource, type Resource } from "./leave-client";

/**
 * Client side of GET /api/v1/leave/quote: what a drafted leave request would charge (the dates that count, the
 * balance before and after, clashes and the leave type's rules). The response shapes mirror
 * src/server/modules/leave-quote/service.ts; the server stays authoritative and re-checks everything on submit.
 */

export type QuoteDayKind = "working" | "half_working" | "rest_day" | "holiday";

export type QuoteDay = {
  date: string;
  kind: QuoteDayKind;
  holidayName: string | null;
  /** Days charged for this date: 0, 0.5 or 1. */
  charge: number;
  /** A weekly off or holiday charged only because the sandwich rule bridges it. */
  sandwiched: boolean;
};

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

export type HalfDaySession = "first_half" | "second_half";

export type LeaveQuote = {
  employeeId: string;
  leaveType: string;
  startsOn: string;
  endsOn: string;
  halfDaySession: HalfDaySession | null;
  calendarDays: number;
  chargeableDays: number;
  requestedDays: number;
  sandwichedDays: number;
  restDays: number;
  holidayDays: number;
  workWeek: string | null;
  sandwichRule: string;
  days: QuoteDay[];
  balance: { tracked: boolean; available: number | null; after: number | null };
  overlaps: Array<{ id: string; leaveType: string; startsOn: string; endsOn: string; status: string }>;
  policy: { code: string | null; allowHalfDay: boolean; reasonMandatory: boolean; documentAfterDays: number | null };
  issues: QuoteIssue[];
};

/** GET /api/v1/leave/quote/holidays: the next holidays at the employee's location. */
export type UpcomingHoliday = { date: string; name: string };

/** URL of the employee's upcoming holidays from their own today. */
export function upcomingHolidaysUrl(employeeId: string, from: string): string {
  return `/api/v1/leave/quote/holidays?${new URLSearchParams({ employeeId, from }).toString()}`;
}

export type QuoteRequest = {
  employeeId: string;
  leaveType: string;
  startsOn: string;
  endsOn: string;
  halfDaySession: HalfDaySession | null;
  /** The applicant's own day count (SCR-030 manual quantity); null = the calendar count. */
  days: number | null;
};

/** What the summary panel shows: nothing to quote yet, the quote on its way, the quote, or why it failed. */
export type QuoteView =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; quote: LeaveQuote }
  | { status: "error"; message: string };

/** Quiet time after the last change before the quote is fetched, so typing a date does not fire a request per key. */
export const QUOTE_DEBOUNCE_MS = 250;

/** The quote URL for a drafted request; null when the draft cannot be quoted yet. */
export function quoteUrl(request: QuoteRequest | null): string | null {
  if (!request) return null;
  const params = new URLSearchParams({
    employeeId: request.employeeId,
    leaveType: request.leaveType,
    startsOn: request.startsOn,
    endsOn: request.endsOn,
  });
  if (request.halfDaySession) params.set("halfDaySession", request.halfDaySession);
  if (request.days !== null) params.set("days", String(request.days));
  return `/api/v1/leave/quote?${params.toString()}`;
}

/** The quote for the request being drafted, fetched once the draft has been still for QUOTE_DEBOUNCE_MS. */
export function useLeaveQuote(request: QuoteRequest | null, fallbackError: string): { view: QuoteView; reload: () => void } {
  const url = quoteUrl(request);
  const [settledUrl, setSettledUrl] = useState<string | null>(url);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettledUrl(url), QUOTE_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [url]);
  const { state, reload } = useLeaveResource<LeaveQuote>(settledUrl, fallbackError);
  return { view: toView(url, settledUrl, state), reload };
}

function toView(url: string | null, settledUrl: string | null, state: Resource<LeaveQuote>): QuoteView {
  if (!url) return { status: "idle" };
  // A draft that changed since the last request reads as loading, so a stale quote is never shown as current.
  if (url !== settledUrl || state.status === "loading") return { status: "loading" };
  if (state.status === "error") return { status: "error", message: state.message };
  return { status: "ready", quote: state.data };
}

/** Block issues first, then warnings, then notes; the server's order is kept within a severity. */
export function sortIssues(issues: readonly QuoteIssue[]): QuoteIssue[] {
  const rank: Record<QuoteIssueSeverity, number> = { block: 0, warn: 1, info: 2 };
  return [...issues].sort((a, b) => rank[a.severity] - rank[b.severity]);
}

export function hasBlockingIssue(view: QuoteView): boolean {
  return view.status === "ready" && view.quote.issues.some((issue) => issue.severity === "block");
}
