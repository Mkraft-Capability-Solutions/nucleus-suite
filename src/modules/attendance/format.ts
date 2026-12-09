/**
 * Pure helpers for the redesigned attendance module (unit-tested in attendance.test.ts):
 * durations, months, the calendar grid and the vocabulary for day and request states.
 * Nothing here holds user-facing copy: dates and numbers go through Intl with the caller's locale,
 * and state names are locale keys resolved by the components.
 */

import type { Tone } from "@/design/redesign/ui";
import { missingText } from "@/lib/display/missing";

const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const MONTHS_PER_YEAR = 12;
const DAYS_PER_WEEK = 7;
const WEEKEND_START = 5;
const MONDAY_REFERENCE = new Date(2024, 0, 1); // a Monday
const PERCENT_SCALE = 1000;
const PAD = 2;


const pad = (value: number) => String(value).padStart(PAD, "0");

/** "8:23" for 503 minutes; "Not available" when there is nothing to show. */
export function hm(minutes: number | null | undefined): string {
  if (minutes === null || minutes === undefined || !Number.isFinite(minutes) || minutes <= 0) return missingText();
  const total = Math.round(minutes);
  return `${Math.trunc(total / MINUTES_PER_HOUR)}:${pad(total % MINUTES_PER_HOUR)}`;
}

/** Like hm(), but zero reads "0:00" (an amount used so far, where nothing used is a real answer). */
export function hmZero(minutes: number): string {
  return minutes > 0 ? hm(minutes) : `0:${pad(0)}`;
}

/** "42 h 10 m" style total in the reader's locale (team and month figures). */
export function hoursLabel(minutes: number | null | undefined, locale: string): string {
  const unit = (value: number, name: "hour" | "minute") => new Intl.NumberFormat(locale, { style: "unit", unit: name, unitDisplay: "narrow", maximumFractionDigits: 0 }).format(value);
  if (!minutes || minutes <= 0) return unit(0, "hour");
  const hours = Math.trunc(minutes / MINUTES_PER_HOUR);
  const rest = Math.round(minutes % MINUTES_PER_HOUR);
  return rest ? `${unit(hours, "hour")} ${unit(rest, "minute")}` : unit(hours, "hour");
}

/** A whole-number-friendly percentage in the reader's locale (value 0-100). */
export function percentLabel(value: number | null, locale: string): string {
  if (value === null) return missingText(locale);
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 }).format(value / 100);
}

/** Local calendar date as YYYY-MM-DD (never shifted through UTC). */
export function isoDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export type Month = { year: number; month: number }; // month 1-12

export function monthOf(date: Date): Month {
  return { year: date.getFullYear(), month: date.getMonth() + 1 };
}

export function shiftMonth(value: Month, delta: number): Month {
  const index = value.year * MONTHS_PER_YEAR + (value.month - 1) + delta;
  return { year: Math.floor(index / MONTHS_PER_YEAR), month: (index % MONTHS_PER_YEAR) + 1 };
}

export function monthKey(value: Month): string {
  return `${value.year}-${pad(value.month)}`;
}

export function monthRange(value: Month): { from: string; to: string } {
  const last = new Date(value.year, value.month, 0).getDate();
  const key = monthKey(value);
  return { from: `${key}-01`, to: `${key}-${pad(last)}` };
}

export function monthLabel(value: Month, locale: string): string {
  return new Date(value.year, value.month - 1, 1).toLocaleDateString(locale, { month: "long", year: "numeric" });
}

/** "Mon 3 Nov" style label for a YYYY-MM-DD date. */
export function dayLabel(date: string | null | undefined, locale: string, withYear = false): string {
  if (!date) return missingText(locale);
  const value = new Date(`${date.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(value.getTime())) return date;
  return value.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short", ...(withYear ? { year: "numeric" } : {}) });
}

/** Local clock time ("09:05") of a timestamp, or null. */
export function clockLabel(value: string | null | undefined, locale: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
}

/** Short weekday names, Monday first, in the reader's locale. */
export function weekdayLabels(locale: string): string[] {
  return Array.from({ length: DAYS_PER_WEEK }, (_, index) => {
    const date = new Date(MONDAY_REFERENCE);
    date.setDate(MONDAY_REFERENCE.getDate() + index);
    return date.toLocaleDateString(locale, { weekday: "short" });
  });
}

/** True for the Saturday and Sunday columns of the Monday-first calendar. */
export const isWeekendColumn = (position: number) => position >= WEEKEND_START;

/**
 * The weeks of a month for a Monday-first calendar: every cell is a YYYY-MM-DD date or null
 * (padding before the 1st and after the last day). Always whole weeks.
 */
export function calendarWeeks(value: Month): Array<Array<string | null>> {
  const first = new Date(value.year, value.month - 1, 1);
  const days = new Date(value.year, value.month, 0).getDate();
  const lead = (first.getDay() + 6) % DAYS_PER_WEEK; // Monday = 0
  const cells: Array<string | null> = Array.from({ length: lead }, () => null);
  for (let day = 1; day <= days; day += 1) cells.push(`${monthKey(value)}-${pad(day)}`);
  while (cells.length % DAYS_PER_WEEK !== 0) cells.push(null);
  const weeks: Array<Array<string | null>> = [];
  for (let index = 0; index < cells.length; index += DAYS_PER_WEEK) weeks.push(cells.slice(index, index + DAYS_PER_WEEK));
  return weeks;
}

/* ------------------------------------------------------------------ */
/* Day states (attendance_days.status)                                 */
/* ------------------------------------------------------------------ */

export type DayKind = "present" | "half_day" | "absent" | "leave" | "holiday" | "weekly_off" | "pending" | "other";

export const DAY_KINDS: readonly DayKind[] = ["present", "half_day", "absent", "leave", "holiday", "weekly_off", "pending", "other"];

const DAY_ALIASES: Record<string, DayKind> = {
  present: "present", locked: "present", computed: "present", on_duty: "present", work_from_home: "present",
  half_day: "half_day", halfday: "half_day",
  absent: "absent",
  leave: "leave", on_leave: "leave",
  holiday: "holiday",
  weekly_off: "weekly_off", week_off: "weekly_off", off: "weekly_off",
  pending: "pending",
};

export function dayKind(status: string | null | undefined): DayKind {
  const key = (status ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
  return DAY_ALIASES[key] ?? "other";
}

/** Colour role of each day kind (the label is the locale key `day_<kind>`). */
export const DAY_TONE: Record<DayKind, Tone> = {
  present: "success", half_day: "warning", absent: "danger", leave: "info", holiday: "accent", weekly_off: "neutral", pending: "warning", other: "neutral",
};

/** Counts of each day kind, for a month summary. */
export function countDays(statuses: ReadonlyArray<string | null | undefined>): Record<DayKind, number> {
  const counts: Record<DayKind, number> = { present: 0, half_day: 0, absent: 0, leave: 0, holiday: 0, weekly_off: 0, pending: 0, other: 0 };
  for (const status of statuses) counts[dayKind(status)] += 1;
  return counts;
}

/** Share of working days attended (a half day counts half); null when there were none. */
export function attendanceRate(counts: Pick<Record<DayKind, number>, "present" | "half_day" | "absent">): number | null {
  const working = counts.present + counts.half_day + counts.absent;
  if (working === 0) return null;
  return Math.round(((counts.present + counts.half_day * 0.5) / working) * PERCENT_SCALE) / (PERCENT_SCALE / 100);
}

/* ------------------------------------------------------------------ */
/* Request states                                                      */
/* ------------------------------------------------------------------ */

export function requestTone(status: string | null | undefined): Tone {
  const value = (status ?? "").toLowerCase();
  if (value.startsWith("approve") || value === "resolved" || value === "credited" || value === "paid" || value === "tagged_to_run") return "success";
  if (value.startsWith("reject") || value === "declined") return "danger";
  if (value === "proposed" || value === "escalated") return "info";
  if (value === "submitted" || value.startsWith("pending") || value === "open" || value === "draft") return "warning";
  return "neutral";
}

/** Readable form of a stored enum value (data, not copy); "Not available" when empty. */
export function humanise(value: string | null | undefined): string {
  if (!value) return missingText();
  const text = value.replace(/[_-]+/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
}

/** Stored request/exception/overtime states that have a locale key `status_<key>`. */
export const KNOWN_STATUSES: readonly string[] = ["submitted", "pending_approval", "approved", "rejected", "credited", "draft", "open", "proposed", "resolved", "tagged_to_run", "paid", "escalated"];

/** The locale-key suffix of a stored status, or null when the vocabulary has no entry for it. */
export function statusKey(status: string | null | undefined): string | null {
  const value = (status ?? "").toLowerCase();
  return KNOWN_STATUSES.includes(value) ? value : null;
}

/* ------------------------------------------------------------------ */
/* Gate-pass rules (mirrors gatePassEligibility in src/lib/hr-rules.ts) */
/* ------------------------------------------------------------------ */

/** Adds minutes to an "HH:MM" clock time; null when it would pass midnight. */
export function addMinutes(time: string, minutes: number): string | null {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  if (!match) return null;
  const total = Number(match[1]) * MINUTES_PER_HOUR + Number(match[2]) + minutes;
  if (total >= HOURS_PER_DAY * MINUTES_PER_HOUR) return null;
  return `${pad(Math.trunc(total / MINUTES_PER_HOUR))}:${pad(total % MINUTES_PER_HOUR)}`;
}
