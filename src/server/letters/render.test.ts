import { describe, expect, it } from "vitest";
import { HR_LETTER_TYPES, letterDate, renderHrLetter, type HrLetterEmployee } from "./render";

const employee: HrLetterEmployee = {
  first_name: "Rohan",
  last_name: "D'Souza",
  employee_code: "EMP-1107",
  designation: "Shift Supervisor",
  department: "Packaging",
  location: "Pune Plant",
  joining_date: "2021-04-01",
  basic_salary_minor: 4_250_000,
  currency: "INR",
  probation_end_date: "2021-09-30",
};

const render = (letterType: (typeof HR_LETTER_TYPES)[number], attributes: Record<string, unknown> = {}, overrides: Partial<HrLetterEmployee> = {}) =>
  renderHrLetter({ employee: { ...employee, ...overrides }, letterType, attributes, employerName: "Asterwood Foods Pvt Ltd", issuedOn: "2026-11-23" });

describe("HR letter rendering", () => {
  it("UT: hr-letter resolves every merge field for every letter type", () => {
    for (const type of HR_LETTER_TYPES) {
      const text = render(type, { relieving_date: "2026-11-30", hike_percentage: "8.5", revised_ctc: "1250000", performance_band: "A", new_location: "Nashik Plant", signatory: "Meera Kulkarni, HR Head" });
      expect(text).not.toMatch(/undefined|null|NaN|\{\{|\}\}/);
      expect(text).toContain("Rohan D'Souza (EMP-1107)");
      expect(text).toContain("23 November 2026");
      expect(text).toContain("For Asterwood Foods Pvt Ltd");
      expect(text).toContain("Meera Kulkarni, HR Head");
    }
  });

  it("UT: hr-letter appointment carries designation, joining date and Intl-formatted salary", () => {
    const text = render("appointment");
    expect(text).toContain("Shift Supervisor in the Packaging department at Pune Plant, with effect from 1 April 2021");
    expect(text).toContain("₹42,500.00");
    expect(text).toContain("probation until 30 September 2021");
  });

  it("UT: hr-letter increment formats revised CTC from major units without float drift", () => {
    const text = render("increment", { hike_percentage: "8.5", revised_ctc: "1250000.10" });
    expect(text).toContain("Increment: 8.5%.");
    expect(text).toContain("Revised annual CTC: ₹12,50,000.10.");
  });

  it("UT: hr-letter relieving prints the relieving date and marks a missing one", () => {
    expect(render("relieving", { relieving_date: "2026-11-30" })).toContain("close of business on 30 November 2026");
    expect(render("relieving")).toContain("[not recorded]");
  });

  it("UT: hr-letter offer and appointment are full letters with every section and the pay structure", () => {
    const detailed = { manager_name: "Anita Rao", manager_designation: "Plant Head", worker_category: "Permanent", cost_centre: "Packaging Line 2",
      pay_components: [{ label: "Basic salary", minor: 4_250_000 }, { label: "House rent allowance", minor: 1_700_000 }] };
    for (const type of ["offer", "appointment"] as const) {
      const text = render(type, {}, detailed);
      for (const heading of ["1. Position and place of work", "2. Compensation", "3. Probation and confirmation", "4. Working hours, attendance and leave", "5. Notice period and separation", "6. Conduct, confidentiality and intellectual property", "7. Documents and verification", "Acceptance"]) expect(text).toContain(heading);
      expect(text).toContain("Reporting to: Anita Rao, Plant Head");
      expect(text).toContain("Gross monthly pay: ₹59,500.00");
      expect(text).toContain("Annual gross pay: ₹7,14,000.00");
      expect(text).not.toContain("## ");
      expect(text.split("\n").length).toBeGreaterThan(40);
    }
  });

  it("UT: hr-letter leaves out clauses whose detail is not on record", () => {
    const text = render("appointment");
    expect(text).not.toMatch(/Reporting to|Employment category|Cost centre|Gross monthly pay/);
    expect(text).not.toMatch(/undefined|null|NaN/);
  });

  it("UT: hr-letter never prints null for missing employee fields", () => {
    const text = render("experience", {}, { last_name: null, designation: null, joining_date: null, basic_salary_minor: null });
    expect(text).not.toMatch(/undefined|null|NaN/);
    expect(text).toContain("Rohan (EMP-1107)");
    expect(letterDate("2026-02-30")).toBeNull();
  });
});
