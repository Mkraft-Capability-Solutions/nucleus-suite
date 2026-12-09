/**
 * Pure helpers for the redesigned leave module (unit-tested in leave.test.ts). Nothing here holds
 * user-facing copy: functions return keys, tones or numbers, and dates are formatted with Intl.
 */

import { missingText } from "@/lib/display/missing";
import type { Tone } from "@/design/redesign/ui";

/** Shared string namespace of the leave screens. */
export const LEAVE_NS = "modules.Leave.Common";

/** A leave type's display name: the stored name, else its code, else the caller's localized fallback. */
export const leaveName = (code: string | null | undefined, stored: string | null | undefined, fallback: string) => stored || code || fallback;

/** The engine key the classic span calculator (services/leaveEngine.js) uses for an API leave code. */
export const ENGINE_KEY: Record<string, string> = { EL: "PRIVILEGE", CL: "CASUAL", SL: "SICK", COFF: "COMP_OFF" };

/** The most days one request may cover (mirrors the apply rules the API enforces). */
export const MAX_REQUEST_DAYS = 60;
/** The most days one comp-off grant may carry (grantCoffSchema). */
export const MAX_COFF_GRANT_DAYS = 10;
/** A comp-off expiring within this many days is flagged. */
export const COFF_EXPIRY_WARNING_DAYS = 14;
const MS_PER_DAY = 86_400_000;
const PERCENT_PRECISION = 100;

export type StateKey = "with_manager" | "with_hod" | "with_hr" | "awaiting" | "approved" | "taken" | "rejected" | "cancelled" | "other";

/** The locale key (under LEAVE_NS, prefix `state_`) and tone for a request's raw status. */
export function requestState(raw: string | null | undefined, endsOn?: string | null, today = isoToday()): { key: StateKey; tone: Tone } {
  const value = (raw ?? "").trim().toLowerCase();
  if (value === "pending_supervisor") return { key: "with_manager", tone: "warning" };
  if (value === "pending_hod") return { key: "with_hod", tone: "warning" };
  if (value === "pending_hr") return { key: "with_hr", tone: "warning" };
  if (value.startsWith("pending")) return { key: "awaiting", tone: "warning" };
  if (value === "approved") return endsOn && endsOn.slice(0, 10) < today ? { key: "taken", tone: "neutral" } : { key: "approved", tone: "success" };
  if (value === "rejected") return { key: "rejected", tone: "danger" };
  if (value === "cancelled" || value === "canceled" || value === "withdrawn") return { key: "cancelled", tone: "neutral" };
  return { key: "other", tone: "neutral" };
}

export const isPending = (raw: string | null | undefined) => (raw ?? "").toLowerCase().startsWith("pending");

export const isoToday = () => new Date().toISOString().slice(0, 10);

/** A day count rounded to two decimals (null stays null). */
export function roundDays(days: number | null | undefined): number | null {
  if (days === null || days === undefined || !Number.isFinite(days)) return null;
  return Math.round(days * PERCENT_PRECISION) / PERCENT_PRECISION;
}

const parse = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00`);

/** "3 Nov – 7 Nov 2026" (or a single day), in the user's locale. */
export function rangeLabel(from: string | null | undefined, to: string | null | undefined, locale: string): string {
  if (!from) return missingText(locale);
  const start = parse(from);
  const end = to ? parse(to) : start;
  if (Number.isNaN(start.getTime())) return from;
  const sameYear = start.getFullYear() === end.getFullYear();
  const first = start.toLocaleDateString(locale, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
  const last = end.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  return from.slice(0, 10) === (to ?? from).slice(0, 10) ? last : `${first} – ${last}`;
}

/** Whether a leave period overlaps [from, to] (all YYYY-MM-DD). */
export function overlaps(startsOn: string | null | undefined, endsOn: string | null | undefined, from: string, to: string): boolean {
  if (!startsOn) return false;
  const end = (endsOn ?? startsOn).slice(0, 10);
  return startsOn.slice(0, 10) <= to && end >= from;
}

/** Whole calendar days from `from` to `to`, inclusive; null when the range is not valid. */
export function inclusiveDays(from: string, to: string): number | null {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  return Math.round((end - start) / MS_PER_DAY) + 1;
}

/** Whether today falls inside an approved leave (so the person can come back early). */
export function canReturnEarly(raw: string, startsOn: string | null, endsOn: string | null, today = isoToday()): boolean {
  return raw.toLowerCase() === "approved" && Boolean(startsOn && endsOn) && startsOn!.slice(0, 10) <= today && endsOn!.slice(0, 10) > today;
}

/* ------------------------------------------------------------------ */
/* Months (Monday-agnostic: only navigation and range)                 */
/* ------------------------------------------------------------------ */

export type Month = { year: number; month: number }; // month 1-12
const MONTHS_PER_YEAR = 12;
const pad2 = (value: number) => String(value).padStart(2, "0");

export const monthOf = (date: Date): Month => ({ year: date.getFullYear(), month: date.getMonth() + 1 });

export function shiftMonth(value: Month, delta: number): Month {
  const index = value.year * MONTHS_PER_YEAR + (value.month - 1) + delta;
  return { year: Math.floor(index / MONTHS_PER_YEAR), month: (index % MONTHS_PER_YEAR) + 1 };
}

export function monthRange(value: Month): { from: string; to: string } {
  const last = new Date(value.year, value.month, 0).getDate();
  const key = `${value.year}-${pad2(value.month)}`;
  return { from: `${key}-01`, to: `${key}-${pad2(last)}` };
}

export const monthLabel = (value: Month, locale: string, style: "long" | "name" = "long") =>
  new Date(value.year, value.month - 1, 1).toLocaleDateString(locale, style === "long" ? { month: "long", year: "numeric" } : { month: "long" });

/** The comp-off leave type's code (a leave type the leave service creates on first grant). */
export const COMP_OFF_CODE = "COFF";
/** Types offered when the organisation has recorded none yet (the API creates them on first use). */
export const DEFAULT_LEAVE_CODES: readonly string[] = ["EL", "CL", "SL"];
