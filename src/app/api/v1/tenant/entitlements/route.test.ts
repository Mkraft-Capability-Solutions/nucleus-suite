import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.fn();
const memberships = vi.fn();
const platformAdmin = vi.fn();
const requireAccess = vi.fn();
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: (...a: unknown[]) => session(...a) } } }));
vi.mock("@/server/identity/context-cache", () => ({ cached: async (_k: string, _t: string[], load: () => unknown) => load(), sessionKey: () => null }));
vi.mock("@/server/identity/tenant-context", () => ({ listTenantMemberships: (...a: unknown[]) => memberships(...a) }));
vi.mock("@/server/identity/tenant-brand", () => ({ loadTenantBrand: async () => ({}) }));
const platformRoles = vi.fn();
vi.mock("@/server/identity/role-labels", async (orig) => ({ ...(await orig<typeof import("@/server/identity/role-labels")>()), platformRoleRefs: (...a: unknown[]) => platformRoles(...a) }));
vi.mock("@/server/platform-admin/access", () => ({ isPlatformAdmin: (...a: unknown[]) => platformAdmin(...a) }));
vi.mock("@/server/entitlements/service", async () => {
  const { z } = await import("zod");
  return { applyEntitlementChanges: vi.fn(), entitlementChangesSchema: z.object({}), entitlementsFor: async () => ({ entries: {} }) };
});
vi.mock("@/server/platform/access", () => ({ enforce: vi.fn(), requireAccess: (...a: unknown[]) => requireAccess(...a), uuidOrNull: () => null }));

import { GET } from "./route";

const get = () => GET(new Request("http://x/api/v1/tenant/entitlements"));

describe("GET /api/v1/tenant/entitlements", () => {
  beforeEach(() => {
    for (const m of [session, memberships, platformAdmin, requireAccess, platformRoles]) m.mockReset();
    session.mockResolvedValue({ user: { id: "u1", email: "a@b.c" } });
    platformRoles.mockResolvedValue([]);
  });
  it("answers a platform operator without memberships with the platform persona and no tenant calls", async () => {
    memberships.mockResolvedValue([]);
    platformAdmin.mockResolvedValue(true);
    const response = await get();
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toMatchObject({ platformAdmin: true, persona: "PLATFORM_OPERATOR", tenant: null, memberships: [] });
    expect(requireAccess).not.toHaveBeenCalled();
  });
  it("returns the stored super admin name for a platform operator without a company", async () => {
    memberships.mockResolvedValue([]);
    platformAdmin.mockResolvedValue(true);
    platformRoles.mockResolvedValue([{ code: "super_admin", name: "Platform Super Admin" }]);
    const { data } = await (await get()).json();
    expect(data.roleLabel).toBe("Platform Super Admin");
    expect(data.roles).toEqual([{ code: "super_admin", name: "Platform Super Admin" }]);
  });
  it("returns the membership role name from the database for a tenant user", async () => {
    memberships.mockResolvedValue([{ tenantId: "t1", tenantName: "T", tenantSlug: "t" }]);
    platformAdmin.mockResolvedValue(false);
    requireAccess.mockResolvedValue({ tenantId: "t1", context: { roles: ["hr-manager"], roleDetails: [{ code: "hr-manager", name: "HR Manager" }], permissions: [] } });
    const { data } = await (await get()).json();
    expect(data.roleLabel).toBe("HR Manager");
    expect(platformRoles).not.toHaveBeenCalled();
  });
  it("lands a manager on the Manager Cockpit (regression: every role landed on Employee Home)", async () => {
    memberships.mockResolvedValue([{ tenantId: "t1", tenantName: "T", tenantSlug: "t" }]);
    platformAdmin.mockResolvedValue(false);
    requireAccess.mockResolvedValue({ tenantId: "t1", context: { roles: ["manager"], roleDetails: [{ code: "manager", name: "Manager" }], permissions: ["employee.read"] } });
    const { data } = await (await get()).json();
    expect(data.persona).toBe("MANAGER");
    expect(data.defaultConsole).toBe("S7");
    expect(data.cockpits).toEqual(["S7", "S8"]);
  });
  it("defaults a member refused their persona console to a cockpit they may open", async () => {
    memberships.mockResolvedValue([{ tenantId: "t1", tenantName: "T", tenantSlug: "t" }]);
    platformAdmin.mockResolvedValue(false);
    requireAccess.mockResolvedValue({ tenantId: "t1", context: { roles: ["payroll-admin"], roleDetails: [{ code: "payroll-admin", name: "Payroll Admin" }], permissions: ["employee.read"] } });
    const { data } = await (await get()).json();
    expect(data.persona).toBe("FINANCE_MANAGER");
    expect(data.cockpits).not.toContain("S5");
    expect(data.cockpits).toContain(data.defaultConsole);
  });
  it("keeps the existing path (403) for an ordinary user with no memberships", async () => {
    memberships.mockResolvedValue([]);
    platformAdmin.mockResolvedValue(false);
    requireAccess.mockRejectedValue(Object.assign(new Error("no membership"), { status: 403 }));
    await get();
    expect(requireAccess).toHaveBeenCalledTimes(1);
  });
  it("keeps the existing path for an operator who has a membership", async () => {
    memberships.mockResolvedValue([{ tenantId: "t1" }]);
    platformAdmin.mockResolvedValue(true);
    requireAccess.mockRejectedValue(new Error("tenant path"));
    await get();
    expect(requireAccess).toHaveBeenCalledTimes(1);
  });
});
