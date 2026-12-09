import { describe, expect, it } from "vitest";
import { claimedMinutes } from "./popup-helpers";
import { calendarDaysLeft } from "@/components/Leave/leave-popup-helpers";
import { signedDays } from "@/components/Leave/leave-popup-helpers";

describe("popup summary helpers", () => {
  it("claimedMinutes needs both times with out after in", () => {
    expect(claimedMinutes("09:00", "17:30")).toBe(510);
    expect(claimedMinutes("09:00", "")).toBeNull();
    expect(claimedMinutes("18:00", "09:00")).toBeNull();
  });
  it("calendarDaysLeft counts inclusively and rejects reversed ranges", () => {
    expect(calendarDaysLeft("2026-03-03", "2026-03-05")).toBe(3);
    expect(calendarDaysLeft("2026-03-06", "2026-03-05")).toBeNull();
  });
  it("signedDays applies the direction and keeps NaN for empty input", () => {
    expect(signedDays("credit", "1.5")).toBe(1.5);
    expect(signedDays("deduct", "2")).toBe(-2);
    expect(Number.isNaN(signedDays("credit", ""))).toBe(true);
  });
});
