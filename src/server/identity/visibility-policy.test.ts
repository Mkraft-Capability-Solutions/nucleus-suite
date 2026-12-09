import { describe, expect, it } from "vitest";
import {
  decideApproverNaming,
  decideVisibility,
  NAMED_APPROVER_LEVELS,
  reportingLevelsAbove,
  departmentSubtree,
  hasOrgWideActivity,
  TENANT_LADDER,
  tenantLadderLevel,
  type VisibilityCaller,
  type VisibilityNode,
} from "./visibility-policy";

/**
 * Fixture tree (one tenant, synthetic ids). Engineering line:
 *   owner (C0, no manager) → hradmin (C1) ; architect → manager → lead → employee, plus peerLead under manager,
 *   peerManager under architect (a peer of manager), and eng2 under lead.
 * Sales: salesLead → salesRep (same C2 level, other department). Payroll admin (C2, org-wide permission).
 * A sister company employee (other legal entity) reports to manager.
 */
const ACME = "entity-acme";
const SISTER = "entity-sister";
const node = (employeeId: string, managerEmployeeId: string | null, department: string, level: VisibilityNode["level"] = TENANT_LADDER.member, legalEntityId = ACME): VisibilityNode => ({
  employeeId, userId: `u-${employeeId}`, membershipId: `m-${employeeId}`, managerEmployeeId, department, legalEntityId, level,
});
const TREE: VisibilityNode[] = [
  node("owner", null, "Board", TENANT_LADDER.owner),
  node("hradmin", "owner", "HR", TENANT_LADDER.admin),
  node("architect", "owner", "Engineering"),
  node("manager", "architect", "Engineering"),
  node("peerManager", "architect", "Engineering"),
  node("lead", "manager", "Engineering"),
  node("peerLead", "manager", "Engineering"),
  node("employee", "lead", "Engineering"),
  node("eng2", "lead", "Engineering"),
  node("salesLead", "manager", "Sales"),
  node("salesRep", "salesLead", "Sales"),
  node("payroll", "hradmin", "Finance"),
  node("sisterEng", "manager", "Engineering", TENANT_LADDER.member, SISTER),
  // A member without an employee record (e.g. an external auditor login), C2.
  { employeeId: null, userId: "u-auditor-login", managerEmployeeId: null, department: null, legalEntityId: null, level: TENANT_LADDER.member },
];

const caller = (employeeId: string, overrides: Partial<VisibilityCaller> = {}): VisibilityCaller => {
  const self = TREE.find((n) => n.employeeId === employeeId);
  const level = self?.level ?? TENANT_LADDER.member;
  return { userId: `u-${employeeId}`, employeeId, level, orgWide: level <= TENANT_LADDER.admin, companyIds: [ACME], ...overrides };
};
const sees = (who: VisibilityCaller) => new Set(decideVisibility(who, TREE).employeeIds);

describe("tenant ladder levels", () => {
  it("maps role codes to C0/C1/C2 regardless of case and dashes", () => {
    expect(tenantLadderLevel(["employee", "owner"])).toBe(TENANT_LADDER.owner);
    expect(tenantLadderLevel(["HR-Admin"])).toBe(TENANT_LADDER.admin);
    expect(tenantLadderLevel(["super-admin"])).toBe(TENANT_LADDER.admin);
    expect(tenantLadderLevel(["hr-manager", "manager"])).toBe(TENANT_LADDER.member);
  });
  it("org-wide activity comes from C0/C1 or an org-wide permission, never from manager or employee templates", () => {
    expect(hasOrgWideActivity(TENANT_LADDER.member, ["audit.read"])).toBe(true);
    expect(hasOrgWideActivity(TENANT_LADDER.member, ["employee.write"])).toBe(true);
    expect(hasOrgWideActivity(TENANT_LADDER.member, ["employee.read", "leave.approve", "workforce.travel.team.read"])).toBe(false);
    expect(hasOrgWideActivity(TENANT_LADDER.admin, [])).toBe(true);
  });
});

describe("downward reporting subtree", () => {
  it("an employee sees only self", () => {
    expect([...sees(caller("employee"))]).toEqual(["employee"]);
  });
  it("a lead sees self and its reportees, not its manager or a peer lead", () => {
    const visible = sees(caller("lead"));
    expect([...visible].sort()).toEqual(["employee", "eng2", "lead"]);
    expect(visible.has("manager")).toBe(false);
    expect(visible.has("peerLead")).toBe(false);
  });
  it("a manager sees its department subtree, not the architect or its peer manager", () => {
    const visible = sees(caller("manager"));
    for (const id of ["manager", "lead", "peerLead", "employee", "eng2"]) expect(visible.has(id)).toBe(true);
    for (const id of ["architect", "peerManager", "owner", "hradmin"]) expect(visible.has(id)).toBe(false);
  });
  it("is cycle-safe", () => {
    const cyclic: VisibilityNode[] = [node("a", "b", "Ops"), node("b", "a", "Ops"), node("c", "b", "Ops")];
    expect([...departmentSubtree(cyclic, "a")].sort()).toEqual(["a", "b", "c"]);
  });
});

describe("cross-department", () => {
  it("same level, other department is hidden even inside the reporting line", () => {
    const visible = sees(caller("manager"));
    expect(visible.has("salesLead")).toBe(false);
    expect(visible.has("salesRep")).toBe(false);
  });
  it("a department head sees its own department's subtree only", () => {
    expect([...sees(caller("salesLead"))].sort()).toEqual(["salesLead", "salesRep"]);
  });
  it("an org-wide C2 (payroll admin with audit.read) sees every C2 of its companies but nobody at C1 or C0", () => {
    const visible = sees(caller("payroll", { orgWide: true }));
    for (const id of ["salesRep", "employee", "architect", "manager"]) expect(visible.has(id)).toBe(true);
    expect(visible.has("hradmin")).toBe(false);
    expect(visible.has("owner")).toBe(false);
  });
});

describe("tenant ladder (full access obeys it)", () => {
  it("the tenant owner (C0) sees everyone in its tenant", () => {
    const visible = sees(caller("owner", { companyIds: "ALL" }));
    for (const n of TREE) if (n.employeeId) expect(visible.has(n.employeeId)).toBe(true);
    expect(decideVisibility(caller("owner", { companyIds: "ALL" }), TREE).userIds).toContain("u-auditor-login");
  });
  it("a tenant HR admin (C1, full access) cannot see the tenant owner's activity", () => {
    const result = decideVisibility(caller("hradmin", { companyIds: "ALL" }), TREE);
    expect(result.employeeIds).not.toContain("owner");
    expect(result.userIds).not.toContain("u-owner");
    expect(result.employeeIds).toContain("salesRep");
  });
  it("platform actions inside the tenant are visible to C0 and C1 only", () => {
    expect(decideVisibility(caller("owner", { companyIds: "ALL" }), TREE).seesPlatformActions).toBe(true);
    expect(decideVisibility(caller("hradmin", { companyIds: "ALL" }), TREE).seesPlatformActions).toBe(true);
    expect(decideVisibility(caller("payroll", { orgWide: true }), TREE).seesPlatformActions).toBe(false);
    expect(decideVisibility(caller("manager"), TREE).seesPlatformActions).toBe(false);
  });
});

describe("company and tenant isolation", () => {
  it("a sister company's employee is hidden without the group-wide grant, even on the reporting line", () => {
    expect(sees(caller("manager")).has("sisterEng")).toBe(false);
    expect(sees(caller("hradmin", { companyIds: [ACME] })).has("sisterEng")).toBe(false);
    expect(sees(caller("hradmin", { companyIds: "ALL" })).has("sisterEng")).toBe(true);
  });
  it("returns only ids from the caller's graph: a forged id from another tenant is never returned", () => {
    const forged = "employee-of-another-tenant";
    const result = decideVisibility(caller("owner", { companyIds: "ALL" }), TREE);
    expect(result.employeeIds).not.toContain(forged);
    const known = new Set(TREE.flatMap((n) => (n.employeeId ? [n.employeeId] : [])));
    for (const id of result.employeeIds) expect(known.has(id)).toBe(true);
  });
});

describe("approver naming (owner decision: two levels up the viewer's reporting line)", () => {
  // employee → lead (L1) → manager (L2) → architect (L3) → owner (L4)
  const naming = () => decideApproverNaming(caller("employee"), TREE, decideVisibility(caller("employee"), TREE));
  it("measures levels on the viewer's own reporting line, cycle-safe", () => {
    expect([...reportingLevelsAbove(TREE, "employee")]).toEqual([["lead", 1], ["manager", 2], ["architect", 3], ["owner", 4]]);
    const cyclic: VisibilityNode[] = [node("a", "b", "Ops"), node("b", "a", "Ops")];
    expect([...reportingLevelsAbove(cyclic, "a")]).toEqual([["b", 1]]);
    expect(NAMED_APPROVER_LEVELS).toBe(2);
  });
  it("level 1 (direct manager) is named", () => {
    expect(naming().nameableMembershipIds).toContain("m-lead");
    expect(naming().nameableUserIds).toContain("u-lead");
  });
  it("level 2 (the manager's manager) is named", () => {
    expect(naming().nameableMembershipIds).toContain("m-manager");
  });
  it("level 3 and above are not named but keep their level", () => {
    const result = naming();
    expect(result.nameableMembershipIds).not.toContain("m-architect");
    expect(result.nameableUserIds).not.toContain("u-owner");
    expect(result.levelByMembership["m-architect"]).toBe(3);
    expect(result.levelByMembership["m-owner"]).toBe(4);
  });
  it("naming does not widen activity visibility: the manager's own activity stays hidden", () => {
    expect(decideVisibility(caller("employee"), TREE).userIds).not.toContain("u-lead");
  });
  it("a peer off the reporting line is not named", () => {
    expect(naming().nameableMembershipIds).not.toContain("m-peerLead");
    expect(naming().levelByMembership["m-peerLead"]).toBeUndefined();
  });
});
