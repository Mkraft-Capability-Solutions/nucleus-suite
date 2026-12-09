import { describe, expect, it } from "vitest";
import { isThrottled } from "./break-glass";
import { BREAK_GLASS, canDo, canResetPasswordOf, platformAuditVisibleTo, capabilityScope, grantableRoles, isScopedPrincipal, MANAGE_CAPABILITY, PLATFORM_CAPABILITIES, PLATFORM_LEVEL, purgeBlockedReason, saasAdminScopeProblem, type PlatformCapability } from "./policy";

const OWN: PlatformCapability[] = ["tenants.read", "tenants.manage", "tenants.archive", "data.purge", "demo_data.run", "master_data.run", "super_admins.read", "saas_admins.read", "saas_admins.manage", "tenant_admins.manage", "tenant_users.manage", "audit.read"];
const SUPREME_ONLY: PlatformCapability[] = ["owners.manage", "database.backup", "database.restore"];

describe("control-plane policy matrix (ADR NEW_0018 §4)", () => {
  it("the supreme admin can do everything on every tenant", () => {
    for (const capability of PLATFORM_CAPABILITIES) expect(capabilityScope("platform_admin", capability)).toBe("all");
  });
  it("the platform owner can do everything except creating owners and the database", () => {
    for (const capability of PLATFORM_CAPABILITIES) {
      expect(capabilityScope("platform_owner", capability)).toBe(SUPREME_ONLY.includes(capability) ? null : "all");
    }
  });
  it("a super admin acts only on its own tenants and never on platform roles, config or the database", () => {
    for (const capability of PLATFORM_CAPABILITIES) {
      const expected = capability === "tenants.create" ? "all" : OWN.includes(capability) ? "own" : null;
      expect(capabilityScope("super_admin", capability)).toBe(expected);
    }
    for (const capability of ["platform.config", "tenants.assign_owner", "super_admins.manage", ...SUPREME_ONLY] as const) expect(canDo("super_admin", capability)).toBe(false);
  });
  it("delegation only grants strictly lower levels (no escalation)", () => {
    expect(grantableRoles("platform_admin")).toEqual(["platform_owner", "super_admin", "saas_admin"]);
    expect(grantableRoles("platform_owner")).toEqual(["super_admin", "saas_admin"]);
    expect(grantableRoles("super_admin")).toEqual(["saas_admin"]);
    expect(grantableRoles("saas_admin")).toEqual([]);
  });
  it("ranks saas_admin as L3, below super_admin", () => {
    expect(PLATFORM_LEVEL.platform_admin).toBeLessThan(PLATFORM_LEVEL.platform_owner);
    expect(PLATFORM_LEVEL.platform_owner).toBeLessThan(PLATFORM_LEVEL.super_admin);
    expect(PLATFORM_LEVEL.super_admin).toBeLessThan(PLATFORM_LEVEL.saas_admin);
    expect(MANAGE_CAPABILITY.saas_admin).toBe("saas_admins.manage");
  });
  it("break-glass, platform owner and super admin may grant and revoke saas_admin; a saas admin may not", () => {
    expect(canDo("platform_admin", "saas_admins.manage")).toBe(true);
    expect(capabilityScope("platform_owner", "saas_admins.manage")).toBe("all");
    expect(capabilityScope("super_admin", "saas_admins.manage")).toBe("own");
    expect(canDo("saas_admin", "saas_admins.manage")).toBe(false);
    expect(canDo("saas_admin", "saas_admins.read")).toBe(false);
  });
  it("a super admin must scope a saas admin to one of its companies; owner and supreme may leave it unscoped", () => {
    expect(saasAdminScopeProblem("super_admin", null)).toBe("scope_required");
    expect(saasAdminScopeProblem("super_admin", "00000000-0000-4000-8000-000000000001")).toBeNull();
    expect(saasAdminScopeProblem("platform_owner", null)).toBeNull();
    expect(saasAdminScopeProblem("platform_admin", null)).toBeNull();
  });
  it("a saas admin manages companies, entitlements, users, demo and master data inside its scope only", () => {
    const allowed: PlatformCapability[] = ["tenants.read", "tenants.manage", "demo_data.run", "master_data.run", "tenant_users.manage", "audit.read"];
    for (const capability of PLATFORM_CAPABILITIES) expect(capabilityScope("saas_admin", capability)).toBe(allowed.includes(capability) ? "own" : null);
    expect(isScopedPrincipal("saas_admin")).toBe(true);
    expect(isScopedPrincipal("platform_owner")).toBe(false);
  });
  it("a saas admin can never grant platform roles, use break-glass, back up or restore the database, or run company lifecycle", () => {
    for (const capability of ["owners.manage", "super_admins.manage", "saas_admins.manage", "database.backup", "database.restore", "platform.config", "tenants.create", "tenants.archive", "data.purge", "tenants.assign_owner"] as const) {
      expect(canDo("saas_admin", capability)).toBe(false);
    }
  });
  it("platform audit ladder: each level sees only itself and the levels below (0072)", () => {
    expect(platformAuditVisibleTo("super_admin", "platform_owner", false)).toBe(false);
    expect(platformAuditVisibleTo("super_admin", "platform_admin", false)).toBe(false);
    expect(platformAuditVisibleTo("super_admin", "super_admin", false)).toBe(false);
    expect(platformAuditVisibleTo("super_admin", "saas_admin", false)).toBe(true);
    expect(platformAuditVisibleTo("saas_admin", "super_admin", false)).toBe(false);
    expect(platformAuditVisibleTo("saas_admin", "saas_admin", false)).toBe(false);
    expect(platformAuditVisibleTo("saas_admin", "saas_admin", true)).toBe(true);
    expect(platformAuditVisibleTo("platform_owner", "platform_admin", false)).toBe(false);
    expect(platformAuditVisibleTo("platform_owner", "super_admin", false)).toBe(true);
    expect(platformAuditVisibleTo("platform_admin", "platform_admin", false)).toBe(true);
  });
  it("hard purge needs the company archived for everyone except the supreme admin (D4)", () => {
    expect(purgeBlockedReason("super_admin", "active")).toBe("not_archived");
    expect(purgeBlockedReason("platform_owner", "active")).toBe("not_archived");
    expect(purgeBlockedReason("platform_owner", "archived")).toBeNull();
    expect(purgeBlockedReason("super_admin", null)).toBe("not_archived");
    expect(purgeBlockedReason("platform_admin", "active")).toBeNull();
  });
  it("throttles per account and per client", () => {
    expect(isThrottled({ account: BREAK_GLASS.maxFailuresPerAccount - 1, client: 0 })).toBe(false);
    expect(isThrottled({ account: BREAK_GLASS.maxFailuresPerAccount, client: 0 })).toBe(true);
    expect(isThrottled({ account: 0, client: BREAK_GLASS.maxFailuresPerClient })).toBe(true);
  });
});

describe("password reset ladder (owner directive 2026-12-08)", () => {
  it("lets each principal reset only strictly lower platform levels", () => {
    expect(canResetPasswordOf("platform_admin", "platform_owner")).toBe(true);
    expect(canResetPasswordOf("platform_owner", "super_admin")).toBe(true);
    expect(canResetPasswordOf("platform_owner", "platform_owner")).toBe(false);
    expect(canResetPasswordOf("super_admin", "saas_admin")).toBe(true);
    expect(canResetPasswordOf("super_admin", "super_admin")).toBe(false);
    expect(canResetPasswordOf("super_admin", "platform_owner")).toBe(false);
    expect(canResetPasswordOf("saas_admin", "saas_admin")).toBe(false);
    expect(canResetPasswordOf("saas_admin", "super_admin")).toBe(false);
  });
  it("lets every principal with company-user management reset company users", () => {
    for (const kind of ["platform_admin", "platform_owner", "super_admin", "saas_admin"] as const) expect(canResetPasswordOf(kind, null)).toBe(true);
  });
});
