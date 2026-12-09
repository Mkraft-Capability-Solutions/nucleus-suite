/** Small ISO-date helpers for the profile generators (UTC, no timezone arithmetic). */
const DAY_MS = 86_400_000;
export const addDaysIso = (iso: string, days: number): string => new Date(new Date(`${iso}T00:00:00Z`).getTime() + days * DAY_MS).toISOString().slice(0, 10);
export function addMonthsIso(iso: string, months: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate())).toISOString().slice(0, 10);
}
export const weekdayOf = (iso: string): number => new Date(`${iso}T00:00:00Z`).getUTCDay();
/** Most recent date on or before `iso` that falls on weekday `wd` (0 = Sunday). */
export function lastWeekday(iso: string, wd: number): string {
  const back = (weekdayOf(iso) - wd + 7) % 7;
  return addDaysIso(iso, -back);
}
