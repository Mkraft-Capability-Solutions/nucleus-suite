import { describe, expect, it } from "vitest";
import { DEFAULT_THRESHOLDS, PENDING_EMPLOYEE_TTL_MS, alertHeadline, daysBetween, dedupKey, evaluateCandidates, navigationFor, normaliseThresholds, parseOpenRequest, severityFor } from "./compliance-alerts";

const base = { employeeId: "e1", companyId: "c1", rootGroupId: "g1", category: "VISA_EXPIRY" as const, sourceRef: "visa", title: "Visa expiry" };

describe("compliance alert rules", () => {
  it("counts whole days", () => {
    expect(daysBetween("2026-11-23", "2026-11-30")).toBe(7);
    expect(daysBetween("2026-11-23", "2026-11-20T00:00:00Z")).toBe(-3);
    expect(daysBetween("2026-11-23", "not a date")).toBeNull();
  });
  it("maps default thresholds 90/60/30/15/7/0 to severities", () => {
    expect(DEFAULT_THRESHOLDS).toEqual([90, 60, 30, 15, 7, 0]);
    expect(severityFor(91, DEFAULT_THRESHOLDS)).toBeNull();
    expect(severityFor(90, DEFAULT_THRESHOLDS)).toBe("INFO");
    expect(severityFor(31, DEFAULT_THRESHOLDS)).toBe("INFO");
    expect(severityFor(30, DEFAULT_THRESHOLDS)).toBe("WARNING");
    expect(severityFor(15, DEFAULT_THRESHOLDS)).toBe("WARNING");
    expect(severityFor(8, DEFAULT_THRESHOLDS)).toBe("WARNING");
    expect(severityFor(7, DEFAULT_THRESHOLDS)).toBe("CRITICAL");
    expect(severityFor(0, DEFAULT_THRESHOLDS)).toBe("CRITICAL");
    expect(severityFor(-5, DEFAULT_THRESHOLDS)).toBe("CRITICAL");
  });
  it("normalises thresholds and falls back to defaults", () => {
    expect(normaliseThresholds([30, 30, 7, -1, 1000])).toEqual([30, 7]);
    expect(normaliseThresholds([])).toEqual([90, 60, 30, 15, 7, 0]);
  });
  it("evaluates candidates: out of range dropped, disabled rules skipped, duplicates keep the nearer date", () => {
    const out = evaluateCandidates([
      { ...base, triggerDate: "2026-12-20" },
      { ...base, triggerDate: "2026-12-01" },
      { ...base, sourceRef: "x", triggerDate: "2028-01-01" },
      { ...base, category: "DOCUMENT_EXPIRY", sourceRef: "document:d1", triggerDate: "2026-11-25" },
    ], { DOCUMENT_EXPIRY: { enabled: false, thresholds: [90] } }, "2026-11-23");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ triggerDate: "2026-12-01", daysRemaining: 8, severity: "WARNING", dedupKey: dedupKey("VISA_EXPIRY", "e1", "visa") });
  });
  it("deep-links to the profile's visa section", () => {
    // Regression: the detail used to be an object the workspace listener stringified to "[object Object]" (blank screen).
    expect(navigationFor({ employeeId: "e1", category: "WORK_PERMIT_EXPIRY" })).toEqual({ menu: "people", employeeId: "e1", section: "visa" });
    expect(navigationFor({ employeeId: "e1", category: "DOCUMENT_EXPIRY" }).section).toBe("documents");
    expect(navigationFor({ employeeId: "e1", category: "CUSTOM_DATE_ALERT" }).section).toBe("custom_fields");
  });
  it("validates open requests from events and storage", () => {
    expect(parseOpenRequest({ employeeId: "e1", section: "visa" })).toEqual({ employeeId: "e1", section: "visa" });
    expect(parseOpenRequest(JSON.stringify({ employeeId: "e1", section: "documents", at: 1000 }), 1000 + PENDING_EMPLOYEE_TTL_MS)).toEqual({ employeeId: "e1", section: "documents" });
    expect(parseOpenRequest(JSON.stringify({ employeeId: "e1", section: "documents", at: 1000 }), 1001 + PENDING_EMPLOYEE_TTL_MS)).toBeNull();
    expect(parseOpenRequest({ employeeId: "", section: "visa" })).toBeNull();
    expect(parseOpenRequest({ employeeId: "e1", section: "payroll" })).toBeNull();
    expect(parseOpenRequest("not json")).toBeNull();
    expect(parseOpenRequest(null)).toBeNull();
  });
  it("does not repeat the employee's name in the headline", () => {
    expect(alertHeadline("Visa summary sheet - Farah Ismail", "Farah Ismail")).toBe("Visa summary sheet");
    expect(alertHeadline("Passport (farah ismail)", "Farah Ismail")).toBe("Passport");
    expect(alertHeadline("Farah Ismail: work permit", "Farah Ismail")).toBe("work permit");
    expect(alertHeadline("Visa expiry", "Farah Ismail")).toBe("Visa expiry");
    expect(alertHeadline("Farah Ismail", "Farah Ismail")).toBe("Farah Ismail");
    expect(alertHeadline("Contract (A+B) - Jo", "Jo")).toBe("Contract (A+B)");
  });
});
