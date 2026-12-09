import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/access", () => ({ enforce: () => undefined, tenantTx: async () => [[], [], []] }));
vi.mock("@/server/ops-modules/records", () => ({ statement: (text: string, values: unknown[]) => ({ text, values }) }));

const { COMPLETENESS_FIELDS, daysToAnniversary, summariseToday, weekWindow } = await import("./hr-operations-today");

const person = (overrides: Partial<Parameters<typeof summariseToday>[0][number]>) => ({
  id: "e1", name: "Asha Rao", status: "active", joining_date: "2023-03-01", date_of_birth: null, probation_end_date: null,
  filled: COMPLETENESS_FIELDS.length, attendance_status: "present", on_leave: false, leave_ends: null, ...overrides,
});

describe("weekWindow", () => {
  it("runs Monday to Sunday around the given day", () => {
    expect(weekWindow("2026-11-24")).toEqual({ start: "2026-11-23", end: "2026-11-29" });
    expect(weekWindow("2026-11-29")).toEqual({ start: "2026-11-23", end: "2026-11-29" });
  });
});

describe("daysToAnniversary", () => {
  it("counts to this year's date, or next year's once it has passed", () => {
    expect(daysToAnniversary("1990-11-26", "2026-11-24")).toBe(2);
    expect(daysToAnniversary("1990-11-20", "2026-11-24")).toBe(361);
  });
});

describe("summariseToday", () => {
  it("splits active people into present, on leave and no record", () => {
    const view = summariseToday([
      person({ id: "a" }),
      person({ id: "b", attendance_status: "half_day" }),
      person({ id: "c", attendance_status: null, on_leave: true }),
      person({ id: "d", attendance_status: null }),
      person({ id: "e", status: "separated", attendance_status: null }),
    ], "2026-11-24");
    expect(view).toMatchObject({ activeHeadcount: 4, presentToday: 2, onLeaveToday: 1, absentNoRecord: 1 });
  });

  it("measures completeness over the required fields, and returns null for an empty roster", () => {
    expect(summariseToday([person({ filled: COMPLETENESS_FIELDS.length }), person({ filled: 0 })], "2026-11-24").completenessPercent).toBe(50);
    expect(summariseToday([], "2026-11-24").completenessPercent).toBeNull();
  });

  it("lists this week's birthdays, work anniversaries, confirmations and returns in date order", () => {
    const view = summariseToday([
      person({ id: "a", name: "B", date_of_birth: "1991-11-27" }),
      person({ id: "b", name: "A", joining_date: "2021-11-25" }),
      person({ id: "c", name: "C", probation_end_date: "2026-11-24" }),
      person({ id: "d", name: "D", leave_ends: "2026-11-25" }),
    ], "2026-11-24");
    expect(view.moments).toEqual([
      { kind: "confirmation", name: "C", date: "2026-11-24", years: null },
      { kind: "anniversary", name: "A", date: "2026-11-25", years: 5 },
      { kind: "return", name: "D", date: "2026-11-26", years: null },
      { kind: "birthday", name: "B", date: "2026-11-27", years: null },
    ]);
  });

  it("counts joiners whose joining date falls in this week", () => {
    expect(summariseToday([person({ joining_date: "2026-11-26" }), person({ joining_date: "2026-12-02" })], "2026-11-24").joiningThisWeek).toBe(1);
  });
});
