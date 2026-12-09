import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

vi.mock("server-only", () => ({}));
const mocks = vi.hoisted(() => ({ tenantTx: vi.fn(), listLeaveRequests: vi.fn(), listLoans: vi.fn(), listPayslips: vi.fn(), authorize: vi.fn() }));
vi.mock("@/server/platform/access", () => ({ tenantTx: mocks.tenantTx }));
vi.mock("@/lib/db", () => ({ sqlClient: (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }) }));
vi.mock("@/server/identity/authorization", () => ({ authorize: mocks.authorize }));
vi.mock("@/server/leave/service", () => ({ listLeaveRequests: mocks.listLeaveRequests }));
vi.mock("@/server/loans/service", () => ({ listLoans: mocks.listLoans }));
vi.mock("@/server/payroll/payslips", () => ({ listPayslips: mocks.listPayslips }));
const { runLedgerTool } = await import("@/server/ai/nucleus/ledger-tools");

const SELF = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const employee: Access = { tenantId: "t", context: { actorUserId: "u", membershipId: "m", tenantId: "t", employeeId: SELF, permissions: [], roles: ["employee"] } };

describe("ledger tools respect RBAC", () => {
  beforeEach(() => Object.values(mocks).forEach((m) => m.mockReset()));

  it("gives a caller without leave.read only their own leave, from their own record", async () => {
    mocks.authorize.mockReturnValue({ allowed: false });
    mocks.tenantTx.mockResolvedValueOnce([[{ total: 1 }], [{ id: "l1", employee_id: SELF, leave_type: "CL", starts_on: "2026-11-01", ends_on: "2026-11-01", requested_days: 1, status: "approved", reason: null }]]).mockResolvedValueOnce([[{ id: SELF, employee_code: "IT1007", name: "Pranav Kulkarni" }]]);
    const result = await runLedgerTool(employee, "leave_history", {});
    expect(mocks.listLeaveRequests).not.toHaveBeenCalled();
    const [count] = mocks.tenantTx.mock.calls[0][1] as Array<{ values: unknown[] }>;
    expect(count.values).toContain(SELF);
    expect(result.table.rows[0]).toMatchObject({ employee: "Pranav Kulkarni (IT1007)", type: "CL", status: "approved" });
  });

  it("refuses another person's loans to a caller without payroll.read", async () => {
    mocks.authorize.mockReturnValue({ allowed: false });
    await expect(runLedgerTool(employee, "loan_ledger", { employeeId: OTHER })).rejects.toMatchObject({ status: 403 });
    expect(mocks.listLoans).not.toHaveBeenCalled();
  });

  it("uses the module service for tenant-wide reads when permitted", async () => {
    mocks.authorize.mockReturnValue({ allowed: true });
    mocks.listLoans.mockResolvedValue({ items: [{ id: "abcdef12-0000-4000-8000-000000000000", employee_id: OTHER, principal_minor: 12000000, outstanding_minor: 4500000, status: "active", purpose: "Medical" }], total: 1 });
    mocks.tenantTx.mockResolvedValue([[{ id: OTHER, employee_code: "IT1002", name: "Kunal Bhatt" }]]);
    const result = await runLedgerTool(employee, "loan_ledger", {});
    expect(mocks.listLoans).toHaveBeenCalledWith(employee, expect.objectContaining({ employeeId: null }));
    expect(result.table).toMatchObject({ title: "Company loans", total: 1, currency: "INR" });
    expect(result.table.rows[0]).toMatchObject({ loan: "LN-ABCDEF", borrower: "Kunal Bhatt (IT1002)", outstanding: 4500000 });
  });
});
