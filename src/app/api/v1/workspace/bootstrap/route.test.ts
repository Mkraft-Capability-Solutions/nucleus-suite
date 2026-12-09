import { beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.fn();
const memberships = vi.fn();
const platformAdmin = vi.fn();
const resolveContext = vi.fn();
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: (...a: unknown[]) => session(...a) } } }));
vi.mock("@/lib/db", () => ({ databaseConfigured: true }));
vi.mock("@/server/admin/service", () => ({ getSettings: vi.fn() }));
vi.mock("@/server/notifications/service", () => ({ listNotifications: vi.fn() }));
vi.mock("@/server/identity/tenant-context", () => ({ listTenantMemberships: (...a: unknown[]) => memberships(...a), resolveAuthorizationContext: (...a: unknown[]) => resolveContext(...a) }));
vi.mock("@/server/platform-admin/access", () => ({ isPlatformAdmin: (...a: unknown[]) => platformAdmin(...a) }));
vi.mock("@/server/platform/access", () => ({ ACTIVE_TENANT_COOKIE: "tenant" }));

import { GET } from "./route";

describe("GET /api/v1/workspace/bootstrap", () => {
  beforeEach(() => {
    for (const m of [session, memberships, platformAdmin, resolveContext]) m.mockReset();
    session.mockResolvedValue({ user: { id: "u1", name: "N", email: "a@b.c" } });
    memberships.mockResolvedValue([]);
  });
  it("returns the platform persona for an operator with no memberships and loads no tenant data", async () => {
    platformAdmin.mockResolvedValue(true);
    const response = await GET(new Request("http://x/api/v1/workspace/bootstrap"));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ platformAdmin: true, persona: "PLATFORM_OPERATOR", context: null, memberships: [] });
    expect(resolveContext).not.toHaveBeenCalled();
  });
  it("leaves an ordinary user with no memberships without a persona", async () => {
    platformAdmin.mockResolvedValue(false);
    const { data } = await (await GET(new Request("http://x/api/v1/workspace/bootstrap"))).json();
    expect(data).toMatchObject({ platformAdmin: false, persona: null });
  });
});
