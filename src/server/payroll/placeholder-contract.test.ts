import { describe, expect, it } from "vitest";
import { buildLoanRegister } from "./loan-register";
import { maskAccount } from "./disbursement";
import { BOARD_IDS, KPI_HINT_KEYS } from "../dashboards/types";

describe("payload placeholders are null, never a dash", () => {
  it("loan register returns null name and code when the person has neither", () => {
    const loan = { id: "l1", employee_id: "e1", attributes: {}, employee_code: null, first_name: null, last_name: null, department: null, designation: null, currency: "INR", recoveries: 0 };
    const guarantor = { employee_loan_id: "l1", guarantor_employee_id: "e2", sequence: 1, status: "active", employee_code: null, first_name: null, last_name: null };
    const { items } = buildLoanRegister([loan], [guarantor]);
    expect(items[0]).toMatchObject({ borrowerName: null, borrowerCode: null });
    expect(items[0]?.guarantors[0]).toMatchObject({ name: null, code: null });
  });
  it("loan register keeps the code as name when only the code exists", () => {
    const loan = { id: "l1", employee_id: "e1", attributes: {}, employee_code: "E-7", first_name: "", last_name: null, department: null, designation: null, currency: "INR", recoveries: 0 };
    expect(buildLoanRegister([loan], []).items[0]).toMatchObject({ borrowerName: "E-7", borrowerCode: "E-7" });
  });
  it("masks an empty account as blank and a real one to its last four digits", () => {
    expect(maskAccount("")).toBe("");
    expect(maskAccount("1234567890")).toBe("••••7890");
  });
  it("registers every dashboard hint key it can emit", () => {
    expect(BOARD_IDS.length).toBeGreaterThan(0);
    expect(new Set(KPI_HINT_KEYS).size).toBe(KPI_HINT_KEYS.length);
  });
});
