import { beforeEach, describe, expect, it, vi } from "vitest";

const resolveAuthorizationContext = vi.fn();
const cookieValue = vi.fn<() => string | undefined>();

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => { const value = cookieValue(); return value ? { value } : undefined; } }) }));
vi.mock("@/lib/db", () => ({ databaseConfigured: true, sqlClient: Object.assign(() => ({}), { transaction: vi.fn(), query: vi.fn() }) }));
vi.mock("@/server/entitlements/service", () => ({ requireEntitlement: vi.fn() }));
vi.mock("@/server/identity/tenant-context", async () => {
  class IdentityError extends Error {
    constructor(message: string, readonly status: number, readonly reason: string) { super(message); }
  }
  return { IdentityError, resolveAuthorizationContext: (...args: unknown[]) => resolveAuthorizationContext(...args) };
});

const { requireAccess, resolveAccess } = await import("@/server/platform/access");
const { IdentityError } = await import("@/server/identity/tenant-context");
const { HttpError } = await import("@/server/platform/http");

const context = { actorUserId: "u", membershipId: "m", tenantId: "tenant-a", permissions: [], roles: [] };
const request = (headers: Record<string, string> = {}) => new Request("http://localhost/api/v1/unguarded-test", { headers });

describe("requireAccess / resolveAccess tenant selection", () => {
  beforeEach(() => {
    resolveAuthorizationContext.mockReset();
    cookieValue.mockReset();
  });

  it("never takes the tenant from the x-tenant-id header", async () => {
    resolveAuthorizationContext.mockResolvedValue(context);
    await requireAccess(request({ "x-tenant-id": "tenant-b" }));
    expect(resolveAuthorizationContext.mock.calls[0]?.[1]).toBeNull();
  });

  it("passes the active-tenant cookie as the selection", async () => {
    cookieValue.mockReturnValue("tenant-a");
    resolveAuthorizationContext.mockResolvedValue(context);
    await requireAccess(request());
    expect(resolveAuthorizationContext.mock.calls[0]?.[1]).toBe("tenant-a");
  });

  it("maps no membership to a typed 403 NO_TENANT (not 500)", async () => {
    resolveAuthorizationContext.mockRejectedValue(new IdentityError("none", 403, "no_membership"));
    await expect(requireAccess(request())).rejects.toMatchObject({ status: 403, code: "NO_TENANT" });
    await expect(resolveAccess(request())).resolves.toEqual({ kind: "no_membership" });
  });

  it("maps an ambiguous selection to 409 TENANT_SELECTION_REQUIRED", async () => {
    resolveAuthorizationContext.mockRejectedValue(new IdentityError("choose", 409, "tenant_selection_required"));
    const error = await requireAccess(request()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpError);
    expect(error).toMatchObject({ status: 409, code: "TENANT_SELECTION_REQUIRED" });
    await expect(resolveAccess(request())).resolves.toEqual({ kind: "selection_required" });
  });

  it("returns the access for a member", async () => {
    resolveAuthorizationContext.mockResolvedValue(context);
    await expect(resolveAccess(request())).resolves.toEqual({ kind: "tenant", access: { context, tenantId: "tenant-a" } });
  });

  it("maps no session to unauthenticated", async () => {
    resolveAuthorizationContext.mockRejectedValue(new IdentityError("auth", 401, "unauthenticated"));
    await expect(resolveAccess(request())).resolves.toEqual({ kind: "unauthenticated" });
    await expect(requireAccess(request())).rejects.toMatchObject({ status: 401, code: "UNAUTHORIZED" });
  });
});
