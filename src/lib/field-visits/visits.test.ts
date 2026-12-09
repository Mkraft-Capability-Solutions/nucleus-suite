import { describe, expect, it } from "vitest";
import { haversineKm, localDate, minutesBetween, summarizeDay, type FieldVisit } from "./visits";

const visit = (over: Partial<FieldVisit>): FieldVisit => ({
  id: "v-1", version: 1, status: "completed", employeeId: "e-1", visitDate: "2026-12-08", clientName: "Bharat Forge", siteName: "Chakan Works",
  siteAddress: null, purpose: "Quality audit", notes: null, checkInAt: "2026-12-08T04:00:00.000Z", checkIn: { lat: 18.7606, lng: 73.8636 },
  checkOutAt: "2026-12-08T05:30:00.000Z", checkOut: { lat: 18.7606, lng: 73.8636 }, outcome: "completed", durationMinutes: 90,
  reviewReason: null, reviewedAt: null, createdByViewer: true, ...over,
});

describe("haversineKm", () => {
  it("measures_great_circle_distance", () => {
    expect(haversineKm({ lat: 18.5204, lng: 73.8567 }, { lat: 19.076, lng: 72.8777 })).toBeCloseTo(119.9, 0);
    expect(haversineKm({ lat: 10, lng: 10 }, { lat: 10, lng: 10 })).toBe(0);
  });
});

describe("minutesBetween", () => {
  it("returns_whole_minutes_or_null_for_bad_input", () => {
    expect(minutesBetween("2026-12-08T04:00:00Z", "2026-12-08T05:15:29Z")).toBe(75);
    expect(minutesBetween("2026-12-08T05:00:00Z", "2026-12-08T04:00:00Z")).toBeNull();
    expect(minutesBetween(null, "2026-12-08T04:00:00Z")).toBeNull();
  });
});

describe("summarizeDay", () => {
  it("totals_time_on_site_and_distance_between_consecutive_sites_and_ignores_cancelled_visits", () => {
    const now = new Date("2026-12-08T09:00:00.000Z");
    const summary = summarizeDay([
      visit({ id: "b", checkInAt: "2026-12-08T07:00:00.000Z", checkIn: { lat: 18.5204, lng: 73.8567 }, checkOut: null, checkOutAt: null, status: "checked_in", durationMinutes: null, outcome: null }),
      visit({ id: "a" }),
      visit({ id: "x", status: "cancelled", checkInAt: "2026-12-08T06:00:00.000Z", checkIn: { lat: 0, lng: 0 } }),
    ], now);
    expect(summary.visits).toBe(2);
    expect(summary.completed).toBe(1);
    expect(summary.onSiteMinutes).toBe(90 + 120);
    expect(summary.distanceKm).toBeCloseTo(26.8, 0);
    expect(summary.openVisitId).toBe("b");
    expect(summary.lastLocation).toMatchObject({ lat: 18.5204, at: "2026-12-08T07:00:00.000Z" });
  });

  it("is_empty_for_a_day_without_visits", () => {
    expect(summarizeDay([], new Date())).toEqual({ visits: 0, completed: 0, onSiteMinutes: 0, distanceKm: 0, openVisitId: null, lastLocation: null });
  });
});

describe("localDate", () => {
  it("uses_the_organisation_time_zone_for_the_visit_day", () => {
    const instant = new Date("2026-12-08T20:30:00.000Z");
    expect(localDate(instant, "Asia/Kolkata")).toBe("2026-12-09");
    expect(localDate(instant, "UTC")).toBe("2026-12-08");
    expect(localDate(instant, "America/New_York")).toBe("2026-12-08");
  });
});
