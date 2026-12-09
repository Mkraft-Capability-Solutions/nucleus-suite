import { describe, expect, it } from "vitest";
import {
  buildDues,
  challanExternalKey,
  classifyLineCode,
  dueStatus,
  followingMonth,
  matchCalendar,
  recordChallanSchema,
  summariseDues,
  validateChallan,
  type CalendarEntry,
  type ChallanRecord,
  type LineAggregate,
} from "./dues-rules";

const LE_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const LE_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const RUN = { id: "run-1", status: "finalized", scope: "regular" };

const line = (over: Partial<LineAggregate>): LineAggregate => ({
  code: "pf", legalEntityId: LE_A, legalEntityName: "Alpha Industries", stateCode: "MH", currency: "INR", amountMinor: "0", employees: 1, runs: [RUN], ...over,
});

const calendar = (over: Partial<CalendarEntry>): CalendarEntry => ({
  id: "cal-1", legalEntityId: LE_A, head: null, formCode: null, stateCode: null, period: null, dueDate: null, title: null, ...over,
});

describe("statutory dues rules", () => {
  it("classifies payroll line codes by head and side", () => {
    expect(classifyLineCode("tds")).toEqual({ head: "tds", side: "employee" });
    expect(classifyLineCode("pf_employer")).toEqual({ head: "pf", side: "employer" });
    expect(classifyLineCode("basic")).toBeNull();
  });

  it("sums central heads across states and splits state heads per state, exactly in bigint", () => {
    const rows = buildDues({
      period: "2026-11",
      lines: [
        line({ code: "pf", stateCode: "MH", amountMinor: "9007199254740993", employees: 3 }),
        line({ code: "pf", stateCode: "KA", amountMinor: "7", employees: 2 }),
        line({ code: "pt", stateCode: "MH", amountMinor: "20000", employees: 3 }),
        line({ code: "pt", stateCode: "KA", amountMinor: "40000", employees: 2 }),
        line({ code: "basic", amountMinor: "100" }),
      ],
      calendar: [],
      challans: new Map(),
      today: "2026-12-08",
    });
    const pf = rows.find((row) => row.head === "pf");
    expect(pf?.totalMinor).toBe("9007199254741000");
    expect(pf?.stateCode).toBeNull();
    expect(pf?.employees).toBe(5);
    expect(pf?.employerMinor).toBeNull();
    expect(rows.filter((row) => row.head === "pt").map((row) => row.stateCode)).toEqual(["KA", "MH"]);
  });

  it("adds an employer contribution only when the run wrote one", () => {
    const [esi] = buildDues({ period: "2026-11", lines: [line({ code: "esi", amountMinor: "750" }), line({ code: "esi_employer", amountMinor: "3250" })], calendar: [], challans: new Map(), today: "2026-12-08" });
    expect(esi).toMatchObject({ employeeMinor: "750", employerMinor: "3250", totalMinor: "4000" });
  });

  it("marks a due provisional while any contributing run is not final", () => {
    const [tds] = buildDues({ period: "2026-12", lines: [line({ code: "tds", amountMinor: "100", runs: [{ id: "r2", status: "calculated", scope: "regular" }] })], calendar: [], challans: new Map(), today: "2026-12-08" });
    expect(tds?.provisional).toBe(true);
  });

  it("matches the obligation calendar by period tag first, then by the following month", () => {
    const entries = [
      calendar({ id: "generic", formCode: "ECR", dueDate: "2026-12-15" }),
      calendar({ id: "tagged", head: "pf", period: "2026-11", dueDate: "2026-12-14" }),
      calendar({ id: "pt-ka", formCode: "PT-KA", dueDate: "2026-12-20" }),
      calendar({ id: "other-entity", legalEntityId: LE_B, formCode: "TDS", dueDate: "2026-12-07" }),
    ];
    expect(followingMonth("2026-12")).toBe("2027-01");
    expect(matchCalendar(entries, { head: "pf", level: "central", legalEntityId: LE_A, stateCode: null, period: "2026-11" })?.id).toBe("tagged");
    expect(matchCalendar(entries, { head: "pt", level: "state", legalEntityId: LE_A, stateCode: "KA", period: "2026-11" })?.id).toBe("pt-ka");
    expect(matchCalendar(entries, { head: "pt", level: "state", legalEntityId: LE_A, stateCode: "MH", period: "2026-11" })).toBeNull();
    expect(matchCalendar(entries, { head: "tds", level: "central", legalEntityId: LE_A, stateCode: null, period: "2026-11" })).toBeNull();
  });

  it("derives pending, filed and late from the due date and the challan", () => {
    expect(dueStatus({ dueDate: "2026-12-15", paidOn: null, today: "2026-12-08" })).toEqual({ status: "pending", overdueDays: null, paidLateDays: null });
    expect(dueStatus({ dueDate: "2026-12-07", paidOn: null, today: "2026-12-08" })).toEqual({ status: "late", overdueDays: 1, paidLateDays: null });
    expect(dueStatus({ dueDate: "2026-12-15", paidOn: "2026-12-14", today: "2026-12-20" }).status).toBe("filed");
    expect(dueStatus({ dueDate: "2026-12-15", paidOn: "2026-12-18", today: "2026-12-20" })).toEqual({ status: "late", overdueDays: null, paidLateDays: 3 });
    expect(dueStatus({ dueDate: null, paidOn: null, today: "2030-01-01" }).status).toBe("pending");
  });

  it("attaches the challan by its key and reports the variance against the liability", () => {
    const key = challanExternalKey({ period: "2026-11", head: "tds", legalEntityId: LE_A, stateCode: null });
    const challan: ChallanRecord = { id: "c1", key, challanReference: "BSR0510308-00042", paidOn: "2026-12-05", amountPaidMinor: "90000", currency: "INR", bankReference: null, lateReason: null, recordedAt: null };
    const [tds] = buildDues({ period: "2026-11", lines: [line({ code: "tds", amountMinor: "100000" })], calendar: [calendar({ formCode: "TDS", dueDate: "2026-12-07" })], challans: new Map([[key, challan]]), today: "2026-12-08" });
    expect(tds).toMatchObject({ status: "filed", varianceMinor: "-10000", dueDate: "2026-12-07" });
    const totals = summariseDues(tds ? [tds] : []);
    expect(totals).toEqual([{ head: "tds", currency: "INR", totalMinor: "100000", paidMinor: "90000", outstandingMinor: "10000", count: 1, late: 0 }]);
  });

  it("never adds totals across currencies", () => {
    const rows = buildDues({ period: "2026-11", lines: [line({ code: "tds", amountMinor: "100" }), line({ code: "tds", currency: "USD", amountMinor: "5" })], calendar: [], challans: new Map(), today: "2026-12-08" });
    expect(summariseDues(rows).map((total) => `${total.currency}:${total.totalMinor}`).sort()).toEqual(["INR:100", "USD:5"]);
  });

  it("requires a reason for a late payment and refuses a future payment date", () => {
    expect(validateChallan({ paidOn: "2026-12-20", dueDate: "2026-12-15", lateReason: "late", today: "2026-12-21" })).toEqual([{ field: "lateReason", issue: "late_reason_required" }]);
    expect(validateChallan({ paidOn: "2026-12-20", dueDate: "2026-12-15", lateReason: "Bank portal outage on the due date, paid next working day.", today: "2026-12-21" })).toEqual([]);
    expect(validateChallan({ paidOn: "2026-12-30", dueDate: null, lateReason: null, today: "2026-12-21" })).toEqual([{ field: "paidOn", issue: "future_date" }]);
  });

  it("validates the challan request contract", () => {
    const base = { period: "2026-11", head: "pf", legalEntityId: LE_A, stateCode: null, challanReference: "TRRN-1234567", paidOn: "2026-12-10", amountPaidMinor: "123400", currency: "INR" };
    expect(recordChallanSchema.safeParse(base).success).toBe(true);
    expect(recordChallanSchema.safeParse({ ...base, amountPaidMinor: "12.5" }).success).toBe(false);
    expect(recordChallanSchema.safeParse({ ...base, period: "2026-13" }).success).toBe(false);
  });
});
