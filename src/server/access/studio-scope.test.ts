import { describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";
import type { PlatformAdmin } from "@/server/platform-admin/access";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/lib/db", () => ({ databaseConfigured: true, sqlClient: Object.assign(() => ({}), { transaction: vi.fn() }) }));
vi.mock("@/server/platform/access", () => ({ requireAccess: vi.fn() }));
vi.mock("@/server/platform-admin/service", () => ({ auditPlatformStudioSwitch: vi.fn() }));

const { resolveStudioScope, requireStudioTenantAccess } = await import("./studio-scope");
const { HttpError } = await import("@/server/platform/http");

const TENANT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const TENANT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const accessFor = (tenantId: string) => ({ tenantId, context: { tenantId } }) as unknown as Access;
const req = (tenantId?: string) => new Request(`http://local.test/api/v1/access/members${tenantId ? `?tenantId=${tenantId}` : ""}`);

const operator = { kind: "super_admin", userId: "op", operatorId: null, actorRef: "op", email: "caller@example.test", name: "Operator" } as unknown as PlatformAdmin;

function deps(opts: { tenant: string | null; operator: boolean; memberOf?: string[] }) {
  const audit = vi.fn(async () => undefined);
  return {
    audit,
    deps: {
      requireAccess: async (_request: Request, requested?: string) => {
        if (requested && opts.memberOf?.includes(requested)) return accessFor(requested);
        if (!opts.tenant) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "no membership" });
        return accessFor(opts.tenant);
      },
      sessionUser: async () => ({ id: "caller", email: "caller@example.test" }),
      isPlatformAdmin: async () => opts.operator,
      requirePlatformAdmin: async () => {
        if (!opts.operator) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "not operator" });
        return operator;
      },
      audit,
    },
  };
}

describe("Access Control Studio tenant scope", () => {
  it("company admin of A lists their own tenant", async () => {
    const scope = await resolveStudioScope(req(), {}, deps({ tenant: TENANT_A, operator: false }).deps);
    expect(scope).toMatchObject({ kind: "tenant", access: { tenantId: TENANT_A } });
    const own = await resolveStudioScope(req(TENANT_A), {}, deps({ tenant: TENANT_A, operator: false }).deps);
    expect(own.kind).toBe("tenant");
  });

  it("company admin of A gets 403 for tenant B (list and edit)", async () => {
    const d = deps({ tenant: TENANT_A, operator: false });
    await expect(resolveStudioScope(req(TENANT_B), {}, d.deps)).rejects.toMatchObject({ status: 403 });
    await expect(requireStudioTenantAccess(req(TENANT_B), d.deps)).rejects.toMatchObject({ status: 403 });
    expect(d.audit).not.toHaveBeenCalled();
  });

  it("platform operator lists tenant A and tenant B; the switch is audited", async () => {
    const d = deps({ tenant: TENANT_A, operator: true });
    expect((await resolveStudioScope(req(TENANT_A), {}, d.deps)).kind).toBe("tenant");
    const other = await resolveStudioScope(req(TENANT_B), {}, d.deps);
    expect(other).toMatchObject({ kind: "platform", tenantId: TENANT_B });
    expect(d.audit).toHaveBeenCalledWith(expect.objectContaining({ userId: "op" }), TENANT_B, "/api/v1/access/members");
  });

  it("platform operator without any membership can still list a company", async () => {
    const d = deps({ tenant: null, operator: true });
    expect(await resolveStudioScope(req(TENANT_B), {}, d.deps)).toMatchObject({ kind: "platform", tenantId: TENANT_B });
  });

  it("no one edits another company's access through the studio", async () => {
    await expect(requireStudioTenantAccess(req(TENANT_B), deps({ tenant: TENANT_A, operator: true }).deps)).rejects.toMatchObject({ status: 403 });
  });

  it("a member of two companies is served from the requested membership, not the platform path", async () => {
    const d = deps({ tenant: TENANT_A, operator: true, memberOf: [TENANT_A, TENANT_B] });
    expect(await resolveStudioScope(req(TENANT_B), {}, d.deps)).toMatchObject({ kind: "tenant", access: { tenantId: TENANT_B } });
    expect(d.audit).not.toHaveBeenCalled();
  });

  it("rejects a malformed tenant id", async () => {
    await expect(resolveStudioScope(req("not-a-uuid"), {}, deps({ tenant: TENANT_A, operator: true }).deps)).rejects.toMatchObject({ status: 400 });
  });
});
