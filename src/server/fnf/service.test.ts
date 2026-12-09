import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ sqlClient: () => ({}) }));
vi.mock("@/server/platform/access", () => ({ enforce: () => undefined, tenantTx: async () => [], uuidOrNull: (value: string) => value }));

const { computeFnfFigures, computeGratuity } = await import("./service");

describe("full & final settlement statement figures", () => {
  it("UT: fnf gratuity uses completed years of service, not fractional tenure", () => {
    // 5 years 11 months: 5 completed years.
    const figures = computeFnfFigures({ joiningDate: "2020-12-01", exitDate: "2026-11-15", basicMonthlyMinor: 2_600_000, elBalanceDays: 0, noticePeriodDays: 30, daysServed: 30, travelAdvanceMinor: 0 });
    expect(figures.completedYears).toBe(5);
    expect(figures.gratuityMinor).toBe(7_500_000);
  });

  it("UT: fnf gratuity is zero below five completed years", () => {
    expect(computeFnfFigures({ joiningDate: "2021-12-01", exitDate: "2026-11-30", basicMonthlyMinor: 2_600_000, elBalanceDays: 0, noticePeriodDays: 30, daysServed: 30, travelAdvanceMinor: 0 }).gratuityMinor).toBe(0);
    expect(computeGratuity(Number.NaN, 10)).toBe(0);
  });

  it("UT: fnf earnings - recoveries = net payable in integer minor units", () => {
    const figures = computeFnfFigures({ joiningDate: "2015-06-15", exitDate: "2026-11-30", basicMonthlyMinor: "3333333", elBalanceDays: 12.5, noticePeriodDays: 60, daysServed: 45, travelAdvanceMinor: 150_000 });
    for (const value of Object.values(figures)) expect(Number.isFinite(value)).toBe(true);
    expect(Number.isInteger(figures.gratuityMinor) && Number.isInteger(figures.elEncashmentMinor) && Number.isInteger(figures.noticeDeductionMinor)).toBe(true);
    expect(figures.earningsMinor).toBe(figures.gratuityMinor + figures.elEncashmentMinor);
    expect(figures.recoveriesMinor).toBe(figures.noticeDeductionMinor + 150_000);
    expect(figures.netPayableMinor).toBe(figures.earningsMinor - figures.recoveriesMinor);
    expect(figures.gratuityMinor).toBe(Math.floor((15 * 3_333_333 * 11) / 26));
    expect(figures.elEncashmentMinor).toBe(Math.floor((3_333_333 * 1250) / 2600));
  });

  it("UT: fnf statement never yields NaN when salary or leave balance is missing", () => {
    const figures = computeFnfFigures({ joiningDate: "2010-01-01", exitDate: "2026-11-30", basicMonthlyMinor: null, elBalanceDays: null, noticePeriodDays: 30, daysServed: 30, travelAdvanceMinor: 0 });
    expect(figures.netPayableMinor).toBe(0);
    expect(Object.values(figures).some((value) => Number.isNaN(value))).toBe(false);
  });
});
