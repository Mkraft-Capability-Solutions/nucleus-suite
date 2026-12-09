const MINUTES_PER_HOUR = 60;

/** Minutes between two HH:MM clock times on one day; null unless both are set and out is after in. */
export function claimedMinutes(claimedIn: string, claimedOut: string): number | null {
  if (!/^\d{2}:\d{2}$/.test(claimedIn) || !/^\d{2}:\d{2}$/.test(claimedOut)) return null;
  const toMinutes = (value: string) => Number(value.slice(0, 2)) * MINUTES_PER_HOUR + Number(value.slice(3));
  const span = toMinutes(claimedOut) - toMinutes(claimedIn);
  return span > 0 ? span : null;
}
