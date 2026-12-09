const DAY_MS = 86_400_000;

export type AdjustmentDirection = "credit" | "deduct";

/** Calendar days from the return date to the approved end date, inclusive; null for invalid input. */
export function calendarDaysLeft(returnOn: string, endsOn: string): number | null {
  const from = Date.parse(`${returnOn}T00:00:00Z`);
  const to = Date.parse(`${endsOn}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  return Math.round((to - from) / DAY_MS) + 1;
}

/** Signed days from the direction and the magnitude typed; NaN while the magnitude is not a number. */
export function signedDays(direction: AdjustmentDirection, magnitude: string): number {
  const value = Math.abs(Number(magnitude));
  if (magnitude.trim() === "" || !Number.isFinite(value)) return Number.NaN;
  return direction === "deduct" ? -value : value;
}
