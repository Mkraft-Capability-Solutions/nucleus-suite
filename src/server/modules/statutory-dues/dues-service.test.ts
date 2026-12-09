import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

const repo = vi.hoisted(() => ({
  legalEntityExists: vi.fn(),
  selectCalendar: vi.fn(),
  selectChallanByKey: vi.fn(),
  selectChallans: vi.fn(),
  selectLineAggregates: vi.fn(),
  selectMinorUnits: vi.fn(),
  selectPeriods: vi.fn(),
  upsertChallan: vi.fn(),
}));

vi.mock("server-only", () => ({}));
vi.mock("./dues-repository", () => repo);
vi.mock("@/server/platform/access", () => ({
  enforce: (context: { permissions: readonly string[] }, action: string) => {
    if (!context.permissions.includes(action)) throw Object.assign(new Error("FORBIDDEN"), { status: 403 });
  },
}));

const { loadStatutoryDues, recordChallan } = await import("./dues-service");

const TENANT = "00000000-0000-4000-8000-000000000001";
const LE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const access = (permissions: string[]): Access =>
  ({ tenantId: TENANT, context: { tenantId: TENANT, actorUserId: "u", membershipId: "m", employeeId: null, permissions, roles: [] } }) as Access;

const reader = access(["compliance.filing.read"]);
const approver = access(["compliance.filing.read", "compliance.filing.approve"]);

const lineRow = (code: string, amount: string, state: string | null = "MH") => ({
  code, legal_entity_id: LE, legal_entity_name: "Alpha Industries", state_code: state, currency: "INR", amount_minor: amount, employees: "12",
  runs: [{ id: "run-1", status: "finalized", scope: "regular" }],
});

const pastPeriod = (() => {
  const date = new Date();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() - 2);
  return date.toISOString().slice(0, 7);
})();

describe("statutory dues service", () => {
  beforeEach(() => Object.values(repo).forEach((mock) => mock.mockReset()));

  it("requires compliance.filing.read", async () => {
    await expect(loadStatutoryDues(access(["payroll.read"]), null)).rejects.toMatchObject({ status: 403 });
  });

  it("rejects a malformed period", async () => {
    await expect(loadStatutoryDues(reader, "2026-1")).rejects.toMatchObject({ status: 400 });
  });

  it("returns an honest empty view when no payroll run exists", async () => {
    repo.selectPeriods.mockResolvedValue([]);
    const view = await loadStatutoryDues(reader, null);
    expect(view).toMatchObject({ period: null, rows: [], canRecord: false, employerComputed: false });
    expect(view.notDeducted).toEqual(["tds", "pf", "esi", "pt", "lwf"]);
    expect(repo.selectLineAggregates).not.toHaveBeenCalled();
  });

  it("builds the latest period's dues, flags heads the run did not deduct and loads currency exponents", async () => {
    repo.selectPeriods.mockResolvedValue([pastPeriod]);
    repo.selectLineAggregates.mockResolvedValue([lineRow("tds", "250000", null), lineRow("pf", "180000"), lineRow("pt", "2400")]);
    repo.selectCalendar.mockResolvedValue([]);
    repo.selectChallans.mockResolvedValue([]);
    repo.selectMinorUnits.mockResolvedValue({ INR: 2 });
    const view = await loadStatutoryDues(approver, null);
    expect(view.period).toBe(pastPeriod);
    expect(view.canRecord).toBe(true);
    expect(view.rows.map((row) => row.head)).toEqual(["tds", "pf", "pt"]);
    expect(view.notDeducted).toEqual(["esi", "lwf"]);
    expect(view.minorUnits).toEqual({ INR: 2 });
  });

  const challan = { period: pastPeriod, head: "pf" as const, legalEntityId: LE, stateCode: null, challanReference: "TRRN-77881234", paidOn: `${pastPeriod}-28`, amountPaidMinor: "180000", currency: "INR" };

  it("requires compliance.filing.approve to record a challan", async () => {
    await expect(recordChallan(reader, challan, "r")).rejects.toMatchObject({ status: 403 });
    expect(repo.upsertChallan).not.toHaveBeenCalled();
  });

  it("refuses a challan with no matching payroll liability", async () => {
    repo.legalEntityExists.mockResolvedValue(true);
    repo.selectLineAggregates.mockResolvedValue([lineRow("tds", "250000", null)]);
    repo.selectCalendar.mockResolvedValue([]);
    await expect(recordChallan(approver, challan, "r")).rejects.toMatchObject({ status: 422, code: "STATUTORY_DUE_NOT_FOUND" });
  });

  it("requires a state for a state-levied head", async () => {
    await expect(recordChallan(approver, { ...challan, head: "pt" }, "r")).rejects.toMatchObject({ status: 422, details: [{ field: "stateCode", issue: "required" }] });
  });

  it("requires a late reason when paid after the calendar due date, and records the prior values on correction", async () => {
    repo.legalEntityExists.mockResolvedValue(true);
    repo.selectLineAggregates.mockResolvedValue([lineRow("pf", "180000")]);
    repo.selectCalendar.mockResolvedValue([{ id: "cal-1", legal_entity_id: LE, attributes: { head: "pf", period: pastPeriod, due_date: `${pastPeriod}-15`, title: "PF ECR" } }]);
    await expect(recordChallan(approver, challan, "r")).rejects.toMatchObject({ code: "LATE_PAYMENT_REASON_REQUIRED" });

    repo.selectChallanByKey.mockResolvedValue({ id: "c-old", external_key: "k", data: { challanReference: "OLD" }, created_at: new Date(), updated_at: null });
    repo.upsertChallan.mockResolvedValue("c-1");
    const result = await recordChallan(approver, { ...challan, lateReason: "EPFO portal unavailable on the due date; paid when restored." }, "r");
    expect(result).toEqual({ id: "c-1", key: `CHALLAN:${pastPeriod}:pf:${LE}:-`, status: "late" });
    const args = repo.upsertChallan.mock.calls[0]?.[1] as { before: unknown; reason: string; data: { liabilityMinorAtCapture: string; dueDate: string } };
    expect(args.before).toEqual({ challanReference: "OLD" });
    expect(args.reason).toBe("Statutory challan corrected");
    expect(args.data.liabilityMinorAtCapture).toBe("180000");
    expect(args.data.dueDate).toBe(`${pastPeriod}-15`);
  });
});
