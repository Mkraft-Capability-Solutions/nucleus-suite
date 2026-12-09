import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

const mocks = vi.hoisted(() => ({ enforce: vi.fn(), tenantTx: vi.fn(), ownScope: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db/index", () => ({ sqlClient: { query: (text: string, values: unknown[]) => ({ text, values }) } }));
vi.mock("@/server/platform/access", () => ({ enforce: mocks.enforce, tenantTx: mocks.tenantTx }));
vi.mock("@/server/leave/workspace", () => ({ ownScope: mocks.ownScope }));

const { clampMonths, leaveReport, monthGrid, shapeReport } = await import("@/server/modules/leave-ops/report");
const { leaveReportCsv } = await import("@/lib/leave/leave-report");

const access = { tenantId: "t-1", context: { tenantId: "t-1" } } as unknown as Access;
const TODAY = new Date(Date.UTC(2026, 11, 8));

describe("leave report", () => {
  beforeEach(() => Object.values(mocks).forEach((m) => m.mockReset()));

  it("builds a month grid ending in the current month, crossing the year boundary", () => {
    expect(monthGrid(TODAY, 3)).toEqual(["2026-10", "2026-11", "2026-12"]);
    expect(monthGrid(new Date(Date.UTC(2026, 0, 15)), 2)).toEqual(["2025-12", "2026-01"]);
  });

  it("clamps the month window", () => {
    expect(clampMonths(null)).toBe(6);
    expect(clampMonths(0)).toBe(6);
    expect(clampMonths(99)).toBe(24);
    expect(clampMonths(3.7)).toBe(3);
  });

  it("keeps empty months as zero and sums buckets, ignoring unknown statuses", () => {
    const report = shapeReport(["2026-11", "2026-12"], "tenant", [
      { month: "2026-12", bucket: "approved", days: "2.50", requests: 2 },
      { month: "2026-12", bucket: "pending", days: 1, requests: 1 },
      { month: "2026-12", bucket: null, days: 9, requests: 4 },
      { month: "2025-01", bucket: "approved", days: 9, requests: 1 },
    ], [{ leave_type: "EL", name: null, days: "2.5", requests: 2 }], { employees: 2, requests: 3 });
    expect(report.months).toEqual([
      { month: "2026-11", approved: 0, pending: 0, rejected: 0, requests: 0 },
      { month: "2026-12", approved: 2.5, pending: 1, rejected: 0, requests: 3 },
    ]);
    expect(report.from).toBe("2026-11-01");
    expect(report.to).toBe("2026-12-31");
    expect(report.types).toEqual([{ leaveType: "EL", name: "EL", days: 2.5, requests: 2 }]);
    expect(report.totals).toEqual({ approvedDays: 2.5, pendingDays: 1, rejectedDays: 0, requests: 3, employees: 2 });
  });

  it("reads inside the tenant with leave.read and limits a self-service member to their own requests", async () => {
    mocks.ownScope.mockReturnValue("emp-1");
    mocks.tenantTx.mockResolvedValue([[], [], [{ employees: 1, requests: 0 }]]);
    const report = await leaveReport(access, { months: 2, today: TODAY });
    expect(mocks.enforce).toHaveBeenCalledWith(access.context, "leave.read", { tenantId: "t-1" });
    const statements = mocks.tenantTx.mock.calls[0][1] as Array<{ text: string; values: unknown[] }>;
    expect(statements).toHaveLength(3);
    for (const s of statements) {
      expect(s.text).toContain("r.tenant_id = $1");
      expect(s.values).toEqual(["t-1", "2026-11-01", 2, "emp-1"]);
    }
    expect(report.scope).toBe("self");
    expect(report.months.map((m) => m.month)).toEqual(["2026-11", "2026-12"]);
  });

  it("exports CSV with localized headers and neutralises formula injection", () => {
    const report = shapeReport(["2026-12"], "tenant", [{ month: "2026-12", bucket: "approved", days: 1, requests: 1 }], [], { employees: 1, requests: 1 });
    const csv = leaveReportCsv(report, { month: "=Month", approved: "A", pending: "P", rejected: "R", requests: "N" }, (m) => `M ${m}`);
    expect(csv).toBe('"\'=Month","A","P","R","N"\r\n"M 2026-12","1","0","0","1"\r\n');
  });
});
