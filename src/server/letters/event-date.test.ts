import { describe, expect, it } from "vitest";
import { letterEventDate, probationEnd } from "./render";

const employee = { joining_date: "2018-11-27", probation_end_date: null };

describe("letter event dates", () => {
  it("dates an offer 21-30 days before joining, never today", () => {
    const date = letterEventDate("offer", employee, {}, "2026-11-30", "rec-1");
    const days = (Date.parse("2018-11-27") - Date.parse(date)) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(21);
    expect(days).toBeLessThanOrEqual(30);
    expect(letterEventDate("offer", employee, {}, "2026-11-30", "rec-1")).toBe(date);
  });
  it("uses a recorded offer date first", () => {
    expect(letterEventDate("offer", employee, { offer_date: "2018-10-15" }, "2026-11-30")).toBe("2018-10-15");
  });
  it("dates each letter by its own event", () => {
    expect(letterEventDate("appointment", employee, {}, "2026-11-30")).toBe("2018-11-27");
    expect(probationEnd(employee)).toBe("2019-05-27");
    expect(letterEventDate("confirmation", employee, {}, "2026-11-30")).toBe("2019-05-27");
    expect(letterEventDate("relieving", employee, { relieving_date: "2026-11-15" }, "2026-11-30")).toBe("2026-11-15");
  });
});
