import { describe, expect, it } from "vitest";
import { assignDepartmentIcons, departmentFamily } from "./department-icons";

describe("department icons", () => {
  it("recognises plant and office families", () => {
    expect(departmentFamily("Front Office")).toBe("frontOffice");
    expect(departmentFamily("Machining")).toBe("machining");
    expect(departmentFamily("Stores & Logistics")).toBe("stores");
    expect(departmentFamily("Safety & Compliance")).toBe("safety");
    expect(departmentFamily("Maintenance")).toBe("maintenance");
  });
  it("never repeats an icon within one chart", () => {
    const icons = assignDepartmentIcons(["Stores", "Stores & Logistics", "Finance", "Accounts", "Unknown A", "Unknown B"]);
    expect(new Set(icons).size).toBe(icons.length);
  });
});
