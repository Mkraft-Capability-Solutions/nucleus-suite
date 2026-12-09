import { beforeEach, describe, expect, it, vi } from "vitest";

const detail = {
  id: "slip-1", displayCode: "PS-2026-08-0001", period: "2026-08", currency: "INR", state: "published", generatedAt: "2026-08-31T10:00:00Z",
  employeeCode: "E0001", employeeName: "Asha Rao", runEmployeeId: "run-emp-1",
  lines: {
    earnings: [
      { code: "basic", label: "Basic", amountMinor: 22_000_000 },
      { code: "hra", label: "House Rent Allowance", amountMinor: 8_800_000 },
    ],
    deductions: [{ code: "pf", label: "Provident Fund", amountMinor: 180_000 }],
    informational: [],
    earningsMinor: 30_800_000, deductionsMinor: 180_000, netMinor: 30_620_000,
  },
};

const tenantTx = vi.fn();
vi.mock("@/lib/db", () => ({ sqlClient: Object.assign(() => ({}), { unsafe: (value: string) => value }) }));
vi.mock("@/server/platform/access", () => ({ tenantTx: (...args: unknown[]) => tenantTx(...args) }));
vi.mock("./payslips", () => ({ getPayslipDetail: vi.fn(async () => detail) }));
vi.mock("./components", () => ({
  listComponents: vi.fn(async () => [
    { code: "basic", calculationMethod: "fixed_amount", percentageOf: null, percentageValue: null },
    { code: "hra", calculationMethod: "percentage_of_component", percentageOf: "basic", percentageValue: 40 },
  ]),
}));

const { financialYearOf, getPayslipDocument } = await import("./payslip-document");
const access = { tenantId: "tenant" } as never;

describe("financialYearOf", () => {
  it("maps April–March periods to the Indian financial year", () => {
    expect(financialYearOf("2026-08")).toBe("2026-27");
    expect(financialYearOf("2026-03")).toBe("2025-26");
    expect(financialYearOf("2026-04")).toBe("2026-27");
    expect(financialYearOf("2099-12")).toBe("2099-00");
  });
});

describe("getPayslipDocument", () => {
  beforeEach(() => tenantTx.mockReset());

  it("builds the document from stored data and the component calculation basis", async () => {
    tenantTx.mockResolvedValue([[{
      tenant_name: "Acme", legal_name: "Acme Industries Pvt Ltd", location_name: "Bengaluru", department_name: "Finance",
      designation: "Analyst", pay_date: "2026-08-31", run_attributes: { paid_days: 31, lop_days: 0 },
      declaration: { taxRegime: "new_regime" }, has_disbursement: true,
    }]]);
    const doc = await getPayslipDocument(access, "slip-1");
    expect(doc.employer).toEqual({ name: "Acme Industries Pvt Ltd", location: "Bengaluru", logoUrl: null });
    expect(doc.employee).toEqual({ code: "E0001", name: "Asha Rao", department: "Finance", designation: "Analyst" });
    expect(doc).toMatchObject({ paidDays: 31, lopDays: 0, taxRegime: "new_regime", financialYear: "2026-27", paymentMode: "bank_transfer", netMinor: 30_620_000 });
    expect(doc.earnings[1]).toEqual({ code: "hra", label: "House Rent Allowance", amountMinor: 8_800_000, method: "percentage_of_component", percentageOf: "basic", percentageValue: 40 });
    expect(doc.deductions[0].method).toBeNull();
  });

  it("reports unrecorded values as null instead of inventing them", async () => {
    tenantTx.mockResolvedValue([[{
      tenant_name: "Acme", legal_name: null, location_name: null, department_name: null, designation: null,
      pay_date: null, run_attributes: { gross_minor: 1 }, declaration: null, has_disbursement: false,
    }]]);
    const doc = await getPayslipDocument(access, "slip-1");
    expect(doc.employer.name).toBe("Acme");
    expect(doc).toMatchObject({ paidDays: null, lopDays: null, taxRegime: null, paymentMode: null, payDate: null });
  });
});
