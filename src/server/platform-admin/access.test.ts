import { beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
const query = vi.fn();

vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: (...args: unknown[]) => getSession(...args) } } }));
vi.mock("@/lib/db", () => {
  const sqlClient = Object.assign((strings: TemplateStringsArray, ...values: unknown[]) => query(strings.join("?"), values), {
    transaction: async (statements: unknown[]) => Promise.all(statements),
  });
  return { databaseConfigured: true, sqlClient };
});

const { decideSuperAdmin, platformPrincipalFrom, requirePlatformAdmin } = await import("@/server/platform-admin/access");
const { GET: listTenants } = await import("@/app/api/v1/platform/tenants/route");
const { GET: listRoles, POST: grantRole } = await import("@/app/api/v1/platform/roles/route");
const { BREAK_GLASS } = await import("@/server/platform-control/policy");

const tenantAdmin = { id: "user-tenant-admin", email: "admin@company.test", name: "Company Admin" };
type Role = "platform_owner" | "super_admin" | null;
const deps = (opts: { operator?: string | null; user?: typeof tenantAdmin | null; superAdmin?: boolean; role?: Role; mfa?: "verified" | "setup_required" | "required"; owned?: string[] }) => ({
  operatorForToken: async () => (opts.operator ? { id: opts.operator, role: "platform_admin" as const } : null),
  sessionUser: async () => opts.user ? { ...opts.user, sessionId: "s1" } : null,
  platformRole: async (): Promise<Role> => opts.role ?? (opts.superAdmin ? "super_admin" : null),
  mfaState: async () => opts.mfa ?? "verified",
  tenantInScope: async (_principal: unknown, tenantId: string) => (opts.owned ?? []).includes(tenantId),
});
const opt = (d: ReturnType<typeof deps>, tenantId?: string) => ({ deps: d, tenantId });
const withCookie = (cookie?: string) => new Headers(cookie ? { cookie } : {});
const req = (url: string, init: RequestInit = {}) => new Request(`http://local.test${url}`, init);

beforeEach(() => {
  getSession.mockReset();
  query.mockReset();
});

describe("platformPrincipalFrom", () => {
  it("a valid break-glass session is the platform admin", async () => {
    const principal = await platformPrincipalFrom(withCookie(`${BREAK_GLASS.cookieName}=tok`), deps({ operator: "op-1" }));
    expect(principal).toMatchObject({ kind: "platform_admin", operatorId: "op-1", userId: null });
  });
  it("an application user with the super_admin grant is a super admin", async () => {
    const principal = await platformPrincipalFrom(withCookie(), deps({ user: tenantAdmin, superAdmin: true }));
    expect(principal).toMatchObject({ kind: "super_admin", userId: tenantAdmin.id });
  });
  it("a tenant administrator without a grant is nobody, and an expired break-glass cookie gives nothing", async () => {
    expect(await platformPrincipalFrom(withCookie(), deps({ user: tenantAdmin }))).toBeNull();
    expect(await platformPrincipalFrom(withCookie(`${BREAK_GLASS.cookieName}=old`), deps({ operator: null }))).toBeNull();
  });
  it("decideSuperAdmin is false for anonymous callers", async () => {
    await expect(decideSuperAdmin(null, async () => "super_admin")).resolves.toBe(false);
  });
});

describe("requirePlatformAdmin", () => {
  it("401 without any session", async () => {
    await expect(requirePlatformAdmin(req("/api/v1/platform/tenants"), "tenants.read", opt(deps({})))).rejects.toMatchObject({ status: 401 });
  });
  it("403 for a tenant administrator", async () => {
    await expect(requirePlatformAdmin(req("/api/v1/platform/tenants"), "tenants.read", opt(deps({ user: tenantAdmin })))).rejects.toMatchObject({ status: 403 });
  });
  it("super admin may read its tenants but not manage platform roles, config or the database", async () => {
    const d = deps({ user: tenantAdmin, superAdmin: true });
    await expect(requirePlatformAdmin(req("/x"), "tenants.read", opt(d))).resolves.toMatchObject({ kind: "super_admin" });
    for (const capability of ["super_admins.manage", "owners.manage", "platform.config", "tenants.assign_owner", "database.backup", "database.restore"] as const) {
      await expect(requirePlatformAdmin(req("/x"), capability, opt(d))).rejects.toMatchObject({ status: 403 });
    }
  });
  it("scope isolation: a super admin gets 404 for a tenant it does not own, the owner sees every tenant", async () => {
    const own = "11111111-1111-4111-8111-111111111111";
    const sibling = "22222222-2222-4222-8222-222222222222";
    const superAdmin = deps({ user: tenantAdmin, superAdmin: true, owned: [own] });
    await expect(requirePlatformAdmin(req("/x"), "tenants.manage", opt(superAdmin, own))).resolves.toMatchObject({ kind: "super_admin" });
    await expect(requirePlatformAdmin(req("/x"), "tenants.manage", opt(superAdmin, sibling))).rejects.toMatchObject({ status: 404 });
    const owner = deps({ user: tenantAdmin, role: "platform_owner" });
    await expect(requirePlatformAdmin(req("/x"), "tenants.manage", opt(owner, sibling))).resolves.toMatchObject({ kind: "platform_owner" });
    await expect(requirePlatformAdmin(req("/x"), "owners.manage", opt(owner))).rejects.toMatchObject({ status: 403 });
  });
  it("D6: a platform owner or super admin without a verified second factor is refused", async () => {
    await expect(requirePlatformAdmin(req("/x"), "tenants.read", opt(deps({ user: tenantAdmin, superAdmin: true, mfa: "setup_required" })))).rejects.toMatchObject({ status: 403, code: "MFA_SETUP_REQUIRED" });
    await expect(requirePlatformAdmin(req("/x"), "tenants.read", opt(deps({ user: tenantAdmin, role: "platform_owner", mfa: "required" })))).rejects.toMatchObject({ status: 403, code: "MFA_REQUIRED" });
    await expect(requirePlatformAdmin(req("/x"), "tenants.read", { ...opt(deps({ user: tenantAdmin, superAdmin: true, mfa: "required" })), allowPendingMfa: true })).resolves.toMatchObject({ mfa: "required" });
  });
  it("the supreme admin may do everything, including database backup and restore", async () => {
    const r = req("/x", { headers: { cookie: `${BREAK_GLASS.cookieName}=tok` } });
    for (const capability of ["owners.manage", "database.backup", "database.restore"] as const) {
      await expect(requirePlatformAdmin(r, capability, opt(deps({ operator: "op-1" }), "33333333-3333-4333-8333-333333333333"))).resolves.toMatchObject({ kind: "platform_admin" });
    }
  });
});

describe("/api/v1/platform/** for a tenant administrator (real route handlers)", () => {
  beforeEach(() => {
    getSession.mockResolvedValue({ user: tenantAdmin });
    query.mockResolvedValue([]); // no active platform role
  });
  it("GET /api/v1/platform/tenants is 403 and no tenant query runs", async () => {
    const response = await listTenants(req("/api/v1/platform/tenants"));
    expect(response.status).toBe(403);
    expect(query.mock.calls.every(([text]) => String(text).includes("platform.active_role_of"))).toBe(true);
  });
  it("GET and POST /api/v1/platform/roles are 403", async () => {
    expect((await listRoles(req("/api/v1/platform/roles"))).status).toBe(403);
    const post = req("/api/v1/platform/roles", { method: "POST", headers: { "Idempotency-Key": "k1" }, body: JSON.stringify({ email: "x@y.test", roleCode: "super_admin" }) });
    expect((await grantRole(post)).status).toBe(403);
  });
  it("a super admin is 403 on granting platform roles", async () => {
    query.mockImplementation(async (text: string) => (text.includes("active_role_of") ? [{ role_code: "super_admin" }] : text.includes("principal_mfa") ? [{ enrolled: true, session_valid: true }] : []));
    const post = req("/api/v1/platform/roles", { method: "POST", headers: { "Idempotency-Key": "k2" }, body: JSON.stringify({ email: "x@y.test", roleCode: "super_admin" }) });
    expect((await grantRole(post)).status).toBe(403);
    const owner = req("/api/v1/platform/roles", { method: "POST", headers: { "Idempotency-Key": "k3" }, body: JSON.stringify({ email: "x@y.test", roleCode: "platform_owner" }) });
    expect((await grantRole(owner)).status).toBe(403);
  });
  it("an unreadable control plane fails closed (403), not 500", async () => {
    query.mockRejectedValue(Object.assign(new Error("relation does not exist"), { code: "42P01" }));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect((await listTenants(req("/api/v1/platform/tenants"))).status).toBe(403);
  });
});
