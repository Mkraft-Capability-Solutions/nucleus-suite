import { describe, expect, it } from "vitest";
import { attributeDepartmentNameSql, departmentNameSql, locationNameSql, masterLabelSql, orgLabelSql } from "./org-labels";

describe("organisation display labels", () => {
  it("prefers the master's name and falls back to the stored value, blanks reading as null", () => {
    expect(orgLabelSql("dep.attributes->>'name'", "e.department"))
      .toBe("coalesce(nullif(trim(dep.attributes->>'name'), ''), nullif(trim(e.department), ''))");
  });

  it("looks the code up in the same tenant as the employee row", () => {
    const sql = departmentNameSql("emp");
    expect(sql).toContain("from departments m");
    expect(sql).toContain("m.tenant_id = emp.tenant_id");
    expect(sql).toContain("m.attributes->>'code' = emp.department");
    expect(sql).toContain("nullif(trim(emp.department), '')");
  });

  it("resolves locations from the location master and defaults to the alias e", () => {
    const sql = locationNameSql();
    expect(sql).toContain("from locations m");
    expect(sql).toContain("m.attributes->>'code' = e.location");
  });

  it("resolves a department code copied into a record's attributes", () => {
    expect(attributeDepartmentNameSql("r")).toContain("m.attributes->>'code' = (r.attributes->>'department')");
    expect(masterLabelSql("departments", "t.tenant_id", "t.dept")).toContain("m.tenant_id = t.tenant_id");
  });

  it("rejects anything that is not a plain SQL identifier", () => {
    expect(() => departmentNameSql("e; drop table employees")).toThrow(/Invalid SQL identifier/);
    expect(() => locationNameSql("E")).toThrow(/Invalid SQL identifier/);
  });
});
