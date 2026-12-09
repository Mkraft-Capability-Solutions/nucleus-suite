import { describe, expect, it } from "vitest";
import { REDESIGNED_MODULES } from "@/lib/ui-mode";
import { foldBalanceSummary } from "@/server/leave/balance-summary";
import { canReturnEarly, inclusiveDays, isPending, leaveName, monthRange, overlaps, rangeLabel, requestState, roundDays, shiftMonth } from "./format";

describe("leave formatting", () => {
  it("names leave types from the stored name, else the code, else the fallback", () => {
    expect(leaveName("CL", "Casual Leave", "Leave")).toBe("Casual Leave");
    expect(leaveName("XYZ", null, "Leave")).toBe("XYZ");
    expect(leaveName(null, null, "Leave")).toBe("Leave");
  });

  it("maps request states to keys and tones", () => {
    expect(requestState("pending_supervisor").key).toBe("with_manager");
    expect(requestState("pending_hr").key).toBe("with_hr");
    expect(requestState("approved", "2099-01-01", "2026-11-23")).toEqual({ key: "approved", tone: "success" });
    expect(requestState("approved", "2026-11-01", "2026-11-23")).toEqual({ key: "taken", tone: "neutral" });
    expect(requestState("rejected").tone).toBe("danger");
    expect(isPending("pending_hod")).toBe(true);
    expect(isPending("approved")).toBe(false);
  });

  it("counts days, months and ranges", () => {
    expect(inclusiveDays("2026-11-03", "2026-11-07")).toBe(5);
    expect(inclusiveDays("2026-11-07", "2026-11-03")).toBeNull();
    expect(roundDays(2.499)).toBe(2.5);
    expect(roundDays(null)).toBeNull();
    expect(overlaps("2026-10-30", "2026-11-02", "2026-11-01", "2026-11-30")).toBe(true);
    expect(overlaps("2026-12-01", "2026-12-02", "2026-11-01", "2026-11-30")).toBe(false);
    expect(rangeLabel("2026-11-03", "2026-11-03", "en")).toBe(new Date("2026-11-03T00:00:00").toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric" }));
    expect(monthRange({ year: 2026, month: 2 })).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(shiftMonth({ year: 2026, month: 1 }, -1)).toEqual({ year: 2025, month: 12 });
  });

  it("allows an early return only during approved leave", () => {
    expect(canReturnEarly("approved", "2026-11-20", "2026-11-28", "2026-11-23")).toBe(true);
    expect(canReturnEarly("approved", "2026-11-20", "2026-11-23", "2026-11-23")).toBe(false);
    expect(canReturnEarly("pending_supervisor", "2026-11-20", "2026-11-28", "2026-11-23")).toBe(false);
    expect(canReturnEarly("approved", "2026-11-25", "2026-11-28", "2026-11-23")).toBe(false);
  });

  it("registers the leave redesign for the leaves tab", () => {
    expect(REDESIGNED_MODULES.leave?.tabs).toContain("leaves");
  });
});

describe("leave balance summary", () => {
  it("takes the stored balance, less leave approved since, plus credits since, and keeps pending apart", () => {
    const lines = foldBalanceSummary({
      stored: [{ leave_type: "EL", balance: 24, as_of: "2026-11-22", expires_on: null }, { leave_type: "CL", balance: 1, as_of: "2026-11-22", expires_on: "2026-12-31" }],
      approvedSince: [{ leave_type: "EL", days: 3 }],
      creditedSince: [{ leave_type: "EL", days: 1 }],
      pending: [{ leave_type: "CL", days: 1 }, { leave_type: "SL", days: 2 }],
      takenThisYear: [{ leave_type: "EL", days: 8 }],
      names: [{ code: "EL", name: "Earned Leave" }],
    });
    expect(lines.map((line) => line.leaveType)).toEqual(["CL", "EL", "SL"]);
    expect(lines.find((line) => line.leaveType === "EL")).toMatchObject({ available: 22, approvedSince: 3, creditedSince: 1, takenThisYear: 8, leaveTypeName: "Earned Leave" });
    expect(lines.find((line) => line.leaveType === "CL")).toMatchObject({ available: 1, pending: 1, expiresOn: "2026-12-31" });
    expect(lines.find((line) => line.leaveType === "SL")).toMatchObject({ available: null, pending: 2 });
  });
});
