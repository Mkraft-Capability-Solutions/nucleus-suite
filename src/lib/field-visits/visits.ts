/**
 * Field visit model shared by the field staff screen and the field-visits module (src/server/modules/field-visits).
 *
 * A visit is one client / site stop: check-in with the device location, check-out with the location and an outcome,
 * then an optional review by the employee's manager or the time office. Pure helpers only (no I/O).
 */

export const FIELD_PERMISSION = "workforce.field";
export const FIELD_RESOURCE = "field_visits";

export const VISIT_STATUSES = ["checked_in", "completed", "verified", "flagged", "cancelled"] as const;
export type VisitStatus = (typeof VISIT_STATUSES)[number];

export const VISIT_OUTCOMES = ["completed", "follow_up", "rescheduled", "not_met"] as const;
export type VisitOutcome = (typeof VISIT_OUTCOMES)[number];

export const VISIT_ACTIONS = ["check-out", "cancel", "verify", "flag"] as const;
export type VisitAction = (typeof VISIT_ACTIONS)[number];

/** Review actions need the approve scope and a different person than the visitor. */
export const REVIEW_ACTIONS: readonly VisitAction[] = ["verify", "flag"];

/** Which state an action moves a visit from, and to. */
export const VISIT_TRANSITIONS: Record<VisitAction, { from: readonly VisitStatus[]; to: VisitStatus }> = {
  "check-out": { from: ["checked_in"], to: "completed" },
  cancel: { from: ["checked_in"], to: "cancelled" },
  verify: { from: ["completed", "flagged"], to: "verified" },
  flag: { from: ["completed", "verified"], to: "flagged" },
};

export type GeoPoint = { lat: number; lng: number; accuracyM?: number | null };

export type FieldVisit = {
  id: string;
  version: number;
  status: VisitStatus;
  employeeId: string;
  visitDate: string;
  clientName: string;
  siteName: string;
  siteAddress: string | null;
  purpose: string;
  notes: string | null;
  checkInAt: string;
  checkIn: GeoPoint | null;
  checkOutAt: string | null;
  checkOut: GeoPoint | null;
  outcome: VisitOutcome | null;
  durationMinutes: number | null;
  reviewReason: string | null;
  reviewedAt: string | null;
  createdByViewer: boolean;
};

export type DaySummary = {
  visits: number;
  completed: number;
  onSiteMinutes: number;
  /** Straight-line kilometres between consecutive sites (check-out of one to check-in of the next). */
  distanceKm: number;
  openVisitId: string | null;
  lastLocation: (GeoPoint & { at: string }) | null;
};

const EARTH_RADIUS_KM = 6371.0088;
const toRadians = (degrees: number) => (degrees * Math.PI) / 180;

/** Great-circle distance in kilometres (haversine). */
export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(a.lat)) * Math.cos(toRadians(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Whole minutes between two instants; null when either is missing, invalid or out of order. */
export function minutesBetween(fromIso: string | null, toIso: string | null): number | null {
  if (!fromIso || !toIso) return null;
  const from = Date.parse(fromIso);
  const to = Date.parse(toIso);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return null;
  return Math.round((to - from) / 60_000);
}

const counted = (visit: FieldVisit) => visit.status !== "cancelled";

/** The day's totals. Open visits count their time up to `now`. */
export function summarizeDay(visits: readonly FieldVisit[], now: Date): DaySummary {
  const ordered = visits.filter(counted).sort((a, b) => a.checkInAt.localeCompare(b.checkInAt));
  let onSiteMinutes = 0;
  let distanceKm = 0;
  let previous: GeoPoint | null = null;
  let lastLocation: DaySummary["lastLocation"] = null;
  for (const visit of ordered) {
    onSiteMinutes += visit.durationMinutes ?? minutesBetween(visit.checkInAt, visit.checkOutAt ?? now.toISOString()) ?? 0;
    if (previous && visit.checkIn) distanceKm += haversineKm(previous, visit.checkIn);
    previous = visit.checkOut ?? visit.checkIn ?? previous;
    if (visit.checkOut && visit.checkOutAt) lastLocation = { ...visit.checkOut, at: visit.checkOutAt };
    else if (visit.checkIn) lastLocation = { ...visit.checkIn, at: visit.checkInAt };
  }
  return {
    visits: ordered.length,
    completed: ordered.filter((visit) => visit.status !== "checked_in").length,
    onSiteMinutes,
    distanceKm: Math.round(distanceKm * 10) / 10,
    openVisitId: ordered.find((visit) => visit.status === "checked_in")?.id ?? null,
    lastLocation,
  };
}

/** The calendar date of `now` in an IANA time zone, as YYYY-MM-DD. */
export function localDate(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}
