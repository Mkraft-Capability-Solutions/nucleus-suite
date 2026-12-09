import { afterEach, describe, expect, it, vi } from "vitest";

const SHELL_PATHS = ["/api/v1/operations/profile", "/api/v1/alerts?status=ACTIVE", "/api/v1/people", "/api/v1/cockpits/employee-home", "/api/v1/notifications"];
const ALLOWED = ["/api/v1/platform/tenants", "/api/v1/tenant/entitlements", "/api/v1/workspace/bootstrap"];

async function setup(tenantless: boolean) {
  const network = vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 }));
  vi.stubGlobal("window", { fetch: network, location: { origin: "http://app.test" } });
  const mod = await import("@/lib/http/coalesce-fetch");
  mod.installFetchCoalescing();
  mod.setTenantlessGuard(tenantless);
  return { network, mod };
}

describe("tenant-less principal guard", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it("issues zero tenant-scoped requests for a tenant-less operator, reads and writes alike", async () => {
    const { network } = await setup(true);
    const responses = await Promise.all([
      ...SHELL_PATHS.map((p) => window.fetch(p)),
      window.fetch("/api/v1/people", { method: "POST", body: "{}" }),
    ]);
    expect(network).not.toHaveBeenCalled();
    for (const r of responses) {
      expect(r.status).toBe(403);
      expect((await r.json()).code).toBe("no-tenant");
    }
  });

  it("still calls the allow-listed platform, entitlements and bootstrap paths", async () => {
    const { network } = await setup(true);
    await Promise.all(ALLOWED.map((p) => window.fetch(p)));
    await window.fetch("/api/auth/session");
    const called = (network.mock.calls as unknown as Array<[string]>).map(([p]) => p);
    expect(called).toEqual([...ALLOWED, "/api/auth/session"]);
  });

  it("lets an ordinary tenant user load everything as before", async () => {
    const { network } = await setup(false);
    await Promise.all(SHELL_PATHS.map((p) => window.fetch(p)));
    expect(network).toHaveBeenCalledTimes(SHELL_PATHS.length);
  });

  it("lifts the guard when the principal gains a company", async () => {
    const { network, mod } = await setup(true);
    await window.fetch("/api/v1/people");
    mod.setTenantlessGuard(false);
    await window.fetch("/api/v1/people");
    expect(network).toHaveBeenCalledTimes(1);
  });
});
