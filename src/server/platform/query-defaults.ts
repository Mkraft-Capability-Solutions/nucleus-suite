import "server-only";

import type { Access } from "@/server/platform/access";

/**
 * Defaults for self-service GET parameters, so a screen that opens without them shows the caller's own data instead of a
 * 400: the employee falls back to the caller's own employee record (authorization is still the service's job — a
 * member reading their own record needs only the self scope), date windows fall back to the current month / week.
 * An explicit parameter always wins. A caller with no employee record keeps the original "employeeId is required" 400.
 */

/** The requested employee, else the caller's own employee id, else null. */
export function employeeOrSelf(access: Access, requested: string | null | undefined): string | null {
  const value = requested?.trim();
  return value ? value : access.context.employeeId ?? null;
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** First and last day (YYYY-MM-DD, UTC) of the month containing `today`. */
export function currentMonthRange(today: Date = new Date()): { from: string; to: string } {
  const from = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
  const to = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0));
  return { from: isoDay(from), to: isoDay(to) };
}

/** Monday (YYYY-MM-DD, UTC) of the ISO week containing `today`. */
export function currentWeekMonday(today: Date = new Date()): string {
  const day = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return isoDay(day);
}
