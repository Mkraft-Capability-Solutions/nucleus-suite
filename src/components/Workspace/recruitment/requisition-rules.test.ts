import { describe, expect, it } from "vitest";
import { firstStepWithError, stepErrors, validateRequisition, type RequisitionForm } from "./requisition-rules";

const t = (_key: string, fallback: string) => fallback;
const base: RequisitionForm = {
  title: "Plant engineer", departmentId: "d1", designation: "Engineer", positions: "2", budget: "900000",
  hiringManagerEmployeeId: "e1", requisitionType: "addition", againstPositionCode: "", replacingEmployeeId: "", overrideRequested: false, overrideReason: "",
};

describe("requisition wizard rules", () => {
  it("accepts a complete addition", () => {
    expect(validateRequisition(base, 20, t)).toEqual({});
  });
  it("routes errors to the step that owns the field", () => {
    const errors = validateRequisition({ ...base, title: "x", budget: "", hiringManagerEmployeeId: "" }, 20, t);
    expect(stepErrors(errors, "role")).toEqual(["title"]);
    expect(stepErrors(errors, "headcount")).toEqual(["ctcMaxMinor"]);
    expect(firstStepWithError(errors)).toBe("role");
  });
  it("needs vacated code and incumbent for a replacement but not a designation", () => {
    const errors = validateRequisition({ ...base, requisitionType: "replacement", designation: "" }, 20, t);
    expect(Object.keys(errors).sort()).toEqual(["againstPositionCode", "replacingEmployeeId"]);
  });
  it("requires a justification of the minimum length for an override", () => {
    expect(validateRequisition({ ...base, overrideRequested: true, overrideReason: "short" }, 20, t).overrideReason).toBeDefined();
    expect(firstStepWithError(validateRequisition({ ...base, positions: "100" }, 20, t))).toBe("headcount");
  });
});
