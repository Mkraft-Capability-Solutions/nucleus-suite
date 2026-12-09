import { describe, expect, it } from "vitest";
import { bypassesTenantPlan, isPlatformOperator, isTenantlessPlatformOperator, PLATFORM_TABS } from "./platform-operator";
import { canViewNavigationDomain, canViewNavigationItem } from "./navigation-access";
import { DEFAULT_CONSOLE, personaForRoles, PLATFORM_PERSONA, resolvePersona } from "./personas";

describe("platform operator predicate", () => {
  it("prefers the server access over the cached profile", () => {
    expect(isPlatformOperator({ platformAdmin: false }, { platformAdmin: true })).toBe(true);
    expect(isPlatformOperator({ platformAdmin: true }, { platformAdmin: false })).toBe(false);
    expect(isPlatformOperator({ platformAdmin: true }, null)).toBe(true);
    expect(isPlatformOperator(null, null)).toBe(false);
  });
  it("is tenant-less only without an active company", () => {
    expect(isTenantlessPlatformOperator({ platformAdmin: true, tenantId: null }, null)).toBe(true);
    expect(isTenantlessPlatformOperator({ platformAdmin: true }, { platformAdmin: true, tenant: { id: "t1" } })).toBe(false);
    expect(isTenantlessPlatformOperator({ platformAdmin: false, tenantId: null }, null)).toBe(false);
  });
});

describe("platform persona", () => {
  it("is used only for an operator with no membership", () => {
    expect(resolvePersona([], { platformAdmin: true, hasMembership: false })).toBe(PLATFORM_PERSONA);
    expect(resolvePersona([], { platformAdmin: false, hasMembership: false })).toBe("EMPLOYEE");
    expect(resolvePersona(["admin"], { platformAdmin: true, hasMembership: true })).toBe(personaForRoles(["admin"], { platformAdmin: true }));
    expect(DEFAULT_CONSOLE[PLATFORM_PERSONA]).toBeTruthy();
  });
});

describe("navigation for a tenant-less operator", () => {
  const operator = { platformAdmin: true, tenantId: null, role: PLATFORM_PERSONA };
  const allowed = () => true;
  it("shows all four platform items", () => {
    for (const id of PLATFORM_TABS) expect(canViewNavigationItem({ id, targetTab: id, platformAdminOnly: true }, allowed, operator)).toBe(true);
  });
  it("hides tenant modules and domains", () => {
    expect(canViewNavigationItem({ id: "analytics", targetTab: "analytics", platformAdminOnly: false }, allowed, operator)).toBe(false);
    expect(canViewNavigationDomain("dashboard", allowed, operator)).toBe(false);
    expect(canViewNavigationDomain("platform", allowed, operator)).toBe(true);
  });
  it("leaves an ordinary user unchanged", () => {
    const user = { platformAdmin: false, tenantId: "t1", role: "EMPLOYEE" };
    expect(canViewNavigationItem({ id: "x", targetTab: "x", platformAdminOnly: true }, allowed, user)).toBe(false);
    expect(canViewNavigationDomain("dashboard", allowed, user)).toBe(true);
  });
});

describe("plan gate", () => {
  it("lets a tenant-less super admin open all four platform tabs without a settings entitlement", () => {
    for (const tab of PLATFORM_TABS) expect(bypassesTenantPlan(tab, { platformAdmin: true, tenantId: null }, { platformAdmin: true, tenant: null })).toBe(true);
  });
  it("keeps the not-enabled gate for an ordinary tenant user and for tenant tabs", () => {
    for (const tab of PLATFORM_TABS) expect(bypassesTenantPlan(tab, { platformAdmin: false, tenantId: "t1" }, { platformAdmin: false, tenant: { id: "t1" } })).toBe(false);
    expect(bypassesTenantPlan("settings", { platformAdmin: true, tenantId: null }, null)).toBe(false);
  });
});
