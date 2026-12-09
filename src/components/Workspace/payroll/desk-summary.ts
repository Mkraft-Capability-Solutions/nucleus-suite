/** Pure preview helpers for the travel and claim popups (the server stays authoritative). */

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Calendar days of a trip, both ends included; null while the dates are incomplete or reversed. */
export function tripDays(startDate: string, endDate: string): number | null {
  if (!ISO.test(startDate) || !ISO.test(endDate)) return null;
  const start = Date.parse(`${startDate}T00:00:00Z`);
  const end = Date.parse(`${endDate}T00:00:00Z`);
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return null;
  return Math.round((end - start) / 86_400_000) + 1;
}

/** Share of a ceiling used, 0–1 (or above 1 when over); null without a positive ceiling. */
export function usedShare(usedMinor: number | null, ceilingMinor: number | null): number | null {
  if (usedMinor === null || ceilingMinor === null || ceilingMinor <= 0) return null;
  return usedMinor / ceilingMinor;
}
