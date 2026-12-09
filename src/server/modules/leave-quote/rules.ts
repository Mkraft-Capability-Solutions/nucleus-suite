import type { WorkWeek } from "@/server/access/tenant-profile";

/**
 * Leave day rules (pure, unit-tested): which dates of a requested span are charged against leave.
 *
 * Every input is tenant configuration read by the service — the work week from the company profile, the holidays
 * that apply at the employee's location and the leave type's sandwich rule — so this module holds no business
 * values of its own beyond what each work week means. It reads no database and no clock.
 */

export const SANDWICH_RULES = ["exclude_holidays_and_rest_days", "include_holidays", "include_rest_days", "include_both"] as const;
export type SandwichRule = (typeof SANDWICH_RULES)[number];

/** Used when a leave type has no sandwich rule configured: non-working days inside a leave are not charged. */
export const DEFAULT_SANDWICH_RULE: SandwichRule = "exclude_holidays_and_rest_days";

export type HalfDaySession = "first_half" | "second_half";

/** working = a full working day; half_working = a half working day of the work week; rest_day = a weekly off. */
export type QuoteDayKind = "working" | "half_working" | "rest_day" | "holiday";

export type QuoteDay = {
  date: string;
  kind: QuoteDayKind;
  holidayName: string | null;
  /** Days charged for this date: 0, 0.5 or 1. */
  charge: number;
  /** A non-working day charged only because the sandwich rule bridges it. */
  sandwiched: boolean;
};

/** Weekdays (0 = Sunday … 6 = Saturday) that are rest days and half working days in each work week. */
const WORK_WEEK_PATTERN: Record<WorkWeek, { rest: readonly number[]; half: readonly number[] }> = {
  mon_fri: { rest: [0, 6], half: [] },
  mon_sat: { rest: [0], half: [] },
  mon_thu_half_fri: { rest: [0, 6], half: [5] },
};

/** The longest span a quote covers; longer requests are split by HR. */
export const MAX_QUOTE_SPAN_DAYS = 366;

const DAY_MS = 86_400_000;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Day number since 1970-01-01 for a real YYYY-MM-DD date, otherwise null. */
export function isoDayNumber(iso: string): number | null {
  const match = ISO_DATE.exec(iso);
  if (!match) return null;
  const [, year, month, day] = match;
  const time = Date.UTC(Number(year), Number(month) - 1, Number(day));
  const date = new Date(time);
  if (date.getUTCFullYear() !== Number(year) || date.getUTCMonth() !== Number(month) - 1 || date.getUTCDate() !== Number(day)) return null;
  return Math.round(time / DAY_MS);
}

export type DayRulesInput = {
  startsOn: string;
  endsOn: string;
  /** null when the company has not set its work week: no date is treated as a weekly off. */
  workWeek: WorkWeek | null;
  holidays: ReadonlyArray<{ date: string; name: string }>;
  sandwichRule: SandwichRule;
  halfDaySession: HalfDaySession | null;
};

export type DayRulesResult = {
  days: QuoteDay[];
  calendarDays: number;
  chargeableDays: number;
  sandwichedDays: number;
  restDays: number;
  holidayDays: number;
};

/** Why a span cannot be quoted; the service maps each to a field error. */
export type DayRulesError = "invalid_date" | "ends_before_start" | "span_too_long" | "half_day_single_date";

export class DayRulesViolation extends Error {
  constructor(readonly reason: DayRulesError) {
    super(reason);
    this.name = "DayRulesViolation";
  }
}

export function computeLeaveDays(input: DayRulesInput): DayRulesResult {
  const start = isoDayNumber(input.startsOn);
  const end = isoDayNumber(input.endsOn);
  if (start === null || end === null) throw new DayRulesViolation("invalid_date");
  if (end < start) throw new DayRulesViolation("ends_before_start");
  if (end - start + 1 > MAX_QUOTE_SPAN_DAYS) throw new DayRulesViolation("span_too_long");
  if (input.halfDaySession && start !== end) throw new DayRulesViolation("half_day_single_date");

  const pattern = input.workWeek ? WORK_WEEK_PATTERN[input.workWeek] : null;
  const holidayNames = new Map(input.holidays.map((holiday) => [holiday.date, holiday.name]));
  const days: QuoteDay[] = [];
  for (let n = start; n <= end; n += 1) {
    const moment = new Date(n * DAY_MS);
    const date = moment.toISOString().slice(0, 10);
    const weekday = moment.getUTCDay();
    const holidayName = holidayNames.get(date);
    const kind: QuoteDayKind =
      holidayName !== undefined ? "holiday"
      : pattern?.rest.includes(weekday) ? "rest_day"
      : pattern?.half.includes(weekday) ? "half_working"
      : "working";
    days.push({ date, kind, holidayName: holidayName ?? null, charge: kind === "working" ? 1 : kind === "half_working" ? 0.5 : 0, sandwiched: false });
  }

  // Sandwich rule: non-working days strictly between the first and last charged date count when the policy says so.
  const bridgesHolidays = input.sandwichRule === "include_holidays" || input.sandwichRule === "include_both";
  const bridgesRestDays = input.sandwichRule === "include_rest_days" || input.sandwichRule === "include_both";
  const first = days.findIndex((day) => day.charge > 0);
  const last = days.findLastIndex((day) => day.charge > 0);
  let sandwichedDays = 0;
  if (first >= 0) {
    days.forEach((day, index) => {
      if (index <= first || index >= last) return;
      if ((day.kind === "holiday" && bridgesHolidays) || (day.kind === "rest_day" && bridgesRestDays)) {
        day.charge = 1;
        day.sandwiched = true;
        sandwichedDays += 1;
      }
    });
  }

  // A half day is one date and never more than half a day; on a weekly off or holiday it charges nothing.
  if (input.halfDaySession) {
    for (const day of days) day.charge = Math.min(day.charge, 0.5);
  }

  return {
    days,
    calendarDays: days.length,
    chargeableDays: days.reduce((sum, day) => sum + day.charge, 0),
    sandwichedDays,
    restDays: days.filter((day) => day.kind === "rest_day").length,
    holidayDays: days.filter((day) => day.kind === "holiday").length,
  };
}

/** The tenant's local date (YYYY-MM-DD) for `now`, in its configured time zone (UTC when none is set). */
export function localIsoDate(now: Date, timeZone: string | null): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: timeZone ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit", numberingSystem: "latn" }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
