import { afterEach, describe, expect, it, vi } from "vitest";

describe("fetch coalescing", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it("shares one network request between identical concurrent API reads", async () => {
    let calls = 0;
    const network = vi.fn(async () => { calls += 1; await new Promise((r) => setTimeout(r, 5)); return new Response(JSON.stringify({ n: calls }), { status: 200 }); });
    vi.stubGlobal("window", { fetch: network, location: { origin: "http://app.test" } });
    const { installFetchCoalescing } = await import("@/lib/http/coalesce-fetch");
    installFetchCoalescing();
    const [a, b, c] = await Promise.all([window.fetch("/api/v1/alerts?x=1"), window.fetch("/api/v1/alerts?x=1"), window.fetch("/api/v1/alerts?x=2")]);
    expect(network).toHaveBeenCalledTimes(2);
    expect(await a.json()).toEqual(await b.json());
    expect(c.ok).toBe(true);
  });

  it("never coalesces writes or other origins", async () => {
    const network = vi.fn(async () => new Response("{}", { status: 200 }));
    vi.stubGlobal("window", { fetch: network, location: { origin: "http://app.test" } });
    const { installFetchCoalescing } = await import("@/lib/http/coalesce-fetch");
    installFetchCoalescing();
    await Promise.all([window.fetch("/api/v1/leave-requests", { method: "POST", body: "{}" }), window.fetch("/api/v1/leave-requests", { method: "POST", body: "{}" })]);
    await Promise.all([window.fetch("https://other.test/api/x"), window.fetch("https://other.test/api/x")]);
    expect(network).toHaveBeenCalledTimes(4);
  });

  it("reuses a prefetched dashboard response for a component that mounts a moment later", async () => {
    const network = vi.fn(async () => new Response(JSON.stringify({ ok: 1 }), { status: 200 }));
    vi.stubGlobal("window", { fetch: network, location: { origin: "http://app.test" } });
    const { prefetchApi } = await import("@/lib/http/coalesce-fetch");
    prefetchApi("/api/v1/cockpits/people-command-centre");
    await new Promise((r) => setTimeout(r, 10));
    const later = await window.fetch("/api/v1/cockpits/people-command-centre");
    expect(network).toHaveBeenCalledTimes(1);
    expect(await later.json()).toEqual({ ok: 1 });
  });
});

describe("revisit cache scoping", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  const setup = async () => {
    let n = 0;
    const network = vi.fn(async () => { n += 1; return new Response(JSON.stringify({ n }), { status: 200, headers: { "content-type": "application/json" } }); });
    vi.stubGlobal("window", { fetch: network, location: { origin: "http://app.test" } });
    const mod = await import("@/lib/http/coalesce-fetch");
    mod.installFetchCoalescing();
    const settle = () => new Promise((r) => setTimeout(r, 5));
    return { mod, network, settle };
  };

  it("answers a revisit from memory for the same tenant and user", async () => {
    const { mod, settle } = await setup();
    mod.setFetchCacheScope("tenant-a:user-1");
    await (await window.fetch("/api/v1/cockpits/employee-home")).json();
    await settle();
    const again = await window.fetch("/api/v1/cockpits/employee-home");
    expect(again.headers.get("x-nucleus-cache")).toBe("swr");
    expect(await again.json()).toEqual({ n: 1 });
  });

  it("never serves tenant A's cached read to tenant B or to another user", async () => {
    const { mod, settle } = await setup();
    mod.setFetchCacheScope("tenant-a:user-1");
    await window.fetch("/api/v1/cockpits/people-command-centre");
    await settle();
    mod.setFetchCacheScope("tenant-b:user-1");
    const otherTenant = await window.fetch("/api/v1/cockpits/people-command-centre");
    expect(otherTenant.headers.get("x-nucleus-cache")).toBeNull();
    await settle();
    mod.setFetchCacheScope("tenant-b:user-2");
    const otherUser = await window.fetch("/api/v1/cockpits/people-command-centre");
    expect(otherUser.headers.get("x-nucleus-cache")).toBeNull();
  });

  it("drops cached reads after any write, and never caches without a scope or for denied paths", async () => {
    const { mod, settle } = await setup();
    await window.fetch("/api/v1/leave-requests");
    await settle();
    expect((await window.fetch("/api/v1/leave-requests")).headers.get("x-nucleus-cache")).toBeNull();
    mod.setFetchCacheScope("tenant-a:user-1");
    await window.fetch("/api/v1/leave-requests");
    await settle();
    await window.fetch("/api/v1/leave-requests", { method: "POST", body: "{}" });
    expect((await window.fetch("/api/v1/leave-requests")).headers.get("x-nucleus-cache")).toBeNull();
    await window.fetch("/api/v1/payroll/runs");
    await settle();
    expect((await window.fetch("/api/v1/payroll/runs")).headers.get("x-nucleus-cache")).toBeNull();
  });
});
