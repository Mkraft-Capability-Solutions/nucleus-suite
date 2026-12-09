import { describe, expect, it } from "vitest";
import ar from "@/locales/ar/interface.json";
import bn from "@/locales/bn/interface.json";
import de from "@/locales/de/interface.json";
import en from "@/locales/en/interface.json";
import es from "@/locales/es/interface.json";
import fr from "@/locales/fr/interface.json";
import hi from "@/locales/hi/interface.json";
import ja from "@/locales/ja/interface.json";
import mr from "@/locales/mr/interface.json";
import ta from "@/locales/ta/interface.json";
import te from "@/locales/te/interface.json";
import { REDESIGNED_MODULES, redesignedModuleForTab } from "@/lib/ui-mode";
import { viewerAccess } from "./data";
import {
  DAY_KINDS, KNOWN_STATUSES, addMinutes, attendanceRate, calendarWeeks, countDays, dayKind, hm, hmZero, hoursLabel, monthRange, percentLabel, requestTone, shiftMonth, statusKey, weekdayLabels,
} from "./format";

describe("attendance formatting", () => {
  it("prints durations as H:MM and never a misleading zero", () => {
    expect(hm(503)).toBe("8:23");
    expect(hm(60)).toBe("1:00");
    expect(hm(0)).toBe("Not available");
    expect(hm(null)).toBe("Not available");
    expect(hmZero(0)).toBe("0:00");
    expect(hmZero(90)).toBe("1:30");
  });

  it("writes hour totals with Intl in the reader's locale", () => {
    expect(hoursLabel(0, "en")).toMatch(/^0\s?h$/);
    expect(hoursLabel(150, "en")).toMatch(/^2\s?h 30\s?m/);
    expect(hoursLabel(120, "en")).toMatch(/^2\s?h$/);
    expect(percentLabel(null, "en")).toBe("Not available");
    expect(percentLabel(87.5, "en")).toContain("87.5");
  });

  it("moves between months across year ends", () => {
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
    expect(shiftMonth({ year: 2026, month: 12 }, 1)).toEqual({ year: 2027, month: 1 });
    expect(monthRange({ year: 2028, month: 2 })).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(monthRange({ year: 2026, month: 11 })).toEqual({ from: "2026-11-01", to: "2026-11-30" });
  });

  it("lays a month out in whole Monday-first weeks", () => {
    const weeks = calendarWeeks({ year: 2026, month: 11 }); // 1 Nov 2026 is a Sunday
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    expect(weeks[0]!.slice(0, 6)).toEqual([null, null, null, null, null, null]);
    expect(weeks[0]![6]).toBe("2026-11-01");
    expect(weeks.flat().filter(Boolean)).toHaveLength(30);
    expect(weeks.at(-1)!.at(-1)).toBe(null);
    expect(weekdayLabels("en")).toHaveLength(7);
    expect(weekdayLabels("en")[0]).toMatch(/Mon/);
  });

  it("reads every stored day status into one vocabulary", () => {
    expect(dayKind("present")).toBe("present");
    expect(dayKind("Half day")).toBe("half_day");
    expect(dayKind("half_day")).toBe("half_day");
    expect(dayKind("On Leave")).toBe("leave");
    expect(dayKind("holiday")).toBe("holiday");
    expect(dayKind("pending")).toBe("pending");
    expect(dayKind("mystery")).toBe("other");
    expect(dayKind(null)).toBe("other");
  });

  it("counts a half day as half and leaves holidays out of the rate", () => {
    const counts = countDays(["present", "present", "present", "half_day", "absent", "holiday", "leave"]);
    expect(counts).toMatchObject({ present: 3, half_day: 1, absent: 1, holiday: 1, leave: 1 });
    expect(attendanceRate(counts)).toBe(70);
    expect(attendanceRate({ present: 0, half_day: 0, absent: 0 })).toBeNull();
  });

  it("colours request states and maps them to locale keys", () => {
    expect(statusKey("submitted")).toBe("submitted");
    expect(statusKey("TAGGED_TO_RUN")).toBe("tagged_to_run");
    expect(statusKey("mystery")).toBeNull();
    expect(requestTone("approved")).toBe("success");
    expect(requestTone("rejected")).toBe("danger");
    expect(requestTone("submitted")).toBe("warning");
    expect(requestTone("proposed")).toBe("info");
  });

  it("works out when a gate pass ends", () => {
    expect(addMinutes("10:30", 120)).toBe("12:30");
    expect(addMinutes("22:30", 240)).toBeNull();
    expect(addMinutes("bad", 120)).toBeNull();
  });
});

describe("who sees what", () => {
  it("gives decisions only to attendance.write and the team view to HR roles and managers", () => {
    const employee = viewerAccess({ employeeId: "e1", roles: ["employee"], permissions: ["attendance.read", "attendance.self.read", "attendance.self.write"] });
    expect(employee).toMatchObject({ canDecide: false, canRequest: false, selfOnlyRequests: true, seesTeam: false });
    const manager = viewerAccess({ employeeId: "e2", roles: ["manager"], permissions: ["attendance.read", "attendance.self.write"] });
    expect(manager).toMatchObject({ canDecide: false, seesTeam: true, tenantWide: false });
    const hr = viewerAccess({ employeeId: "e3", roles: ["hr-manager"], permissions: ["attendance.read", "attendance.write"] });
    expect(hr).toMatchObject({ canDecide: true, canRequest: true, seesTeam: true, tenantWide: true });
    expect(viewerAccess(undefined)).toMatchObject({ canDecide: false, seesTeam: false });
  });
});

describe("interface mode", () => {
  it("registers the redesigned attendance on the attendance tab", () => {
    expect(REDESIGNED_MODULES.attendance?.tabs).toEqual(["attendance"]);
    expect(redesignedModuleForTab("payroll")).toBeNull();
    expect(redesignedModuleForTab("attendance")).toBe(REDESIGNED_MODULES.attendance?.status === "completed" ? "attendance" : null);
  });
});

describe("attendance locale keys", () => {
  type Bundle = Record<string, Record<string, string>>;
  const bundles: Record<string, Bundle> = { ar, bn, de, es, fr, hi, ja, mr, ta, te } as unknown as Record<string, Bundle>;
  const source = en as unknown as Bundle;
  const namespaces = Object.keys(source).filter((name) => name.startsWith("modules.Attendance."));

  it("has every namespace and key in all 11 locales", () => {
    expect(namespaces.length).toBeGreaterThan(0);
    for (const [locale, bundle] of Object.entries(bundles)) {
      for (const name of namespaces) {
        expect(Object.keys(bundle[name] ?? {}).sort(), `${locale} ${name}`).toEqual(Object.keys(source[name]!).sort());
      }
    }
  });

  it("names every day kind and every stored status in Common", () => {
    const common = source["modules.Attendance.Common"]!;
    for (const kind of DAY_KINDS) expect(common[`day_${kind}`], kind).toBeTruthy();
    for (const status of KNOWN_STATUSES) expect(common[`status_${status}`], status).toBeTruthy();
  });
});
