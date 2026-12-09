import { describe, expect, it } from "vitest";
import {
  authorizedCockpits,
  landingConsole,
  canAccessCockpit,
  cockpitById,
  cockpitCatalog,
  cockpitIds,
  isAdminPrincipal,
  isScopedOperator,
} from "./cockpit-catalog";

const superAdmin = { permissions: ["employee.read", "attendance.read", "payroll.read", "tenant.read", "tenant.manage"], roles: ["owner"] };
const employee = { permissions: ["employee.read", "attendance.read"], roles: ["employee"] };

describe("cockpit catalog", () => {
  it("registers the eleven cockpits S1 to S11 exactly once", () => {
    expect(cockpitCatalog).toHaveLength(11);
    expect(cockpitCatalog.map((cockpit) => cockpit.code)).toEqual(["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9", "S10", "S11"]);
    expect(new Set(cockpitIds).size).toBe(11);
  });

  it("marks exactly one cockpit as the employee surface", () => {
    const employeeCockpits = cockpitCatalog.filter((cockpit) => cockpit.audience === "employee");
    expect(employeeCockpits.map((cockpit) => cockpit.code)).toEqual(["S8"]);
  });

  it("gives every cockpit an endpoint that matches its id", () => {
    for (const cockpit of cockpitCatalog) {
      expect(cockpit.endpoint).toBe(`/api/v1/cockpits/${cockpit.id}`);
    }
  });
});

describe("isAdminPrincipal", () => {
  it("recognises an administrative principal by permission", () => {
    expect(isAdminPrincipal(["tenant.manage"])).toBe(true);
    expect(isAdminPrincipal(["role.manage"])).toBe(true);
  });

  it("recognises a Super Admin by role even without the permission", () => {
    expect(isAdminPrincipal([], ["owner"])).toBe(true);
  });

  it("does not treat an ordinary employee as administrative", () => {
    expect(isAdminPrincipal(["employee.read"], ["employee"])).toBe(false);
  });
});

describe("cockpit access", () => {
  it("gives the Super Admin every cockpit except the employee home", () => {
    const allowed = authorizedCockpits(superAdmin.permissions, superAdmin.roles);
    expect(allowed.map((cockpit) => cockpit.code)).toEqual(["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S9", "S10"]);
    expect(allowed.some((cockpit) => cockpit.code === "S8")).toBe(false);
  });

  it("gives the employee only the employee home", () => {
    const allowed = authorizedCockpits(employee.permissions, employee.roles);
    expect(allowed.map((cockpit) => cockpit.code)).toEqual(["S8"]);
  });

  it("still enforces the cockpit's own permissions", () => {
    const withoutPayroll = authorizedCockpits(["employee.read", "tenant.manage"], ["owner"]);
    expect(withoutPayroll.some((cockpit) => cockpit.code === "S5")).toBe(false);
    expect(withoutPayroll.some((cockpit) => cockpit.code === "S1")).toBe(true);
  });

  it("refuses an unknown principal entirely", () => {
    expect(authorizedCockpits([], [])).toEqual([]);
  });

  it("resolves a cockpit by id and rejects an unknown one", () => {
    expect(cockpitById("employee-home")?.code).toBe("S8");
    expect(cockpitById("not-a-cockpit")).toBeUndefined();
  });

  it("never admits a cockpit the audience rule excludes, even with every permission", () => {
    const everything = cockpitCatalog.flatMap((cockpit) => cockpit.requiredPermissions).concat("tenant.manage");
    const home = cockpitById("employee-home")!;
    expect(canAccessCockpit(home, everything, ["owner"])).toBe(false);
  });
});

describe("landingConsole", () => {
  it("keeps the persona default when the member may open it", () => {
    expect(landingConsole("S8", ["employee.read"], ["employee"], false).defaultConsole).toBe("S8");
  });

  it("falls back to an allowed cockpit when the persona default is refused", () => {
    const { defaultConsole, cockpits } = landingConsole("S5", ["employee.read"], ["manager"], false);
    expect(cockpits).not.toContain("S5");
    expect(cockpits).toContain(defaultConsole);
  });

  it("opens every cockpit for full access", () => {
    expect(landingConsole("S1", [], ["owner"], true).cockpits).toHaveLength(cockpitCatalog.length);
  });
});

// Regression: every non-administrative role used to be refused every operational cockpit (binary audience rule),
// so each signed-in role landed on Employee Home (S8).
describe("role consoles (regression: every role landed on Employee Home)", () => {
  const base = ["employee.read", "attendance.read"];
  const cases: Array<[string, string, string[], string]> = [
    ["HR_MANAGER", "S2", ["hr-manager"], "S2"],
    ["HR_MANAGER", "S2", ["hr-admin"], "S2"],
    ["FINANCE_MANAGER", "S5", ["payroll-admin"], "S5"],
    ["FINANCE_MANAGER", "S5", ["finance-approver"], "S5"],
    ["MANAGER", "S7", ["manager"], "S7"],
    ["EMPLOYEE", "S8", ["time-office"], "S3"],
    ["EMPLOYEE", "S8", ["recruiter"], "S4"],
    ["EMPLOYEE", "S8", ["auditor"], "S1"],
    ["EMPLOYEE", "S8", ["employee"], "S8"],
  ];
  it.each(cases)("persona %s (default %s) with roles %j lands on %s", (_persona, personaDefault, roles, expected) => {
    const { defaultConsole, cockpits } = landingConsole(personaDefault, [...base, "payroll.read"], roles, false);
    expect(defaultConsole).toBe(expected);
    expect(cockpits).toContain(expected);
    expect(cockpits).toContain("S8");
  });

  it("keeps the cockpit's own permission for an operational role", () => {
    expect(landingConsole("S5", base, ["payroll-admin"], false).cockpits).not.toContain("S5");
  });

  it("does not give a plain employee any operational console", () => {
    expect(authorizedCockpits([...base, "payroll.read", "tenant.read"], ["employee"]).map((c) => c.code)).toEqual(["S8"]);
  });
});

describe("role landing consoles (ACCESS-LOGIN-MATRIX section 3)", () => {
  const land = (permissions: string[], roles: string[], personaDefault = "S8") => landingConsole(personaDefault, permissions, roles, false);
  // Template permission sets of src/server/identity/role-templates.ts, reduced to the keys that decide a console.
  const auditor = ["employee.read", "tenant.read", "attendance.read", "leave.read", "audit.read", "role.read"];
  const itAdmin = ["tenant.read", "employee.read", "membership.read", "membership.manage", "role.read", "integration.sync", "audit.read"];
  const assetAdmin = ["tenant.read", "employee.read", "workforce.assets.team.read", "workforce.assets.team.approve", "audit.read"];

  it("lands the auditor on the read-only Command Centre, with Nucleus Intelligence and Employee Home beside it", () => {
    const result = land(auditor, ["auditor"]);
    expect(result.defaultConsole).toBe("S1");
    expect(result.cockpits).toEqual(["S1", "S8", "S10"]);
  });

  it("lands the IT admin on Nucleus Intelligence and keeps HR consoles closed despite membership.manage", () => {
    const result = land(itAdmin, ["it-admin"]);
    expect(result.defaultConsole).toBe("S10");
    expect(result.cockpits).toEqual(["S8", "S10"]);
    expect(isScopedOperator(["it-admin"])).toBe(true);
    expect(isScopedOperator(["it-admin", "hr-admin"])).toBe(false);
  });

  it("lands the asset admin on Asset Operations and keeps them off HR and payroll consoles", () => {
    const result = land(assetAdmin, ["asset-admin"]);
    expect(result.defaultConsole).toBe("S11");
    expect(result.cockpits).toEqual(expect.arrayContaining(["S11"]));
    expect(result.cockpits).not.toContain("S5");
    expect(result.cockpits).not.toContain("S2");
  });

  it("refuses Asset Operations to a member without the asset permission", () => {
    const cockpit = cockpitById("asset-operations");
    expect(cockpit && canAccessCockpit(cockpit, ["employee.read"], ["asset-admin"])).toBe(false);
  });

  it("keeps the architect (an Employee-role individual contributor) on Employee Home", () => {
    expect(land(["tenant.read", "employee.read", "attendance.read", "leave.read"], ["employee"]).defaultConsole).toBe("S8");
  });
});
