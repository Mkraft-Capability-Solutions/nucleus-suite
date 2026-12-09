import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { cached, clearContextCache, invalidate, sessionKey } = await import("@/server/identity/context-cache");

describe("access context cache", () => {
  beforeEach(() => clearContextCache());

  it("hashes the session cookie and never keys on the raw token", () => {
    const key = sessionKey(new Headers({ cookie: "theme=dark; mkraft.session_token=abc.def" }));
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toContain("abc");
    expect(sessionKey(new Headers())).toBeNull();
  });

  it("serves a repeat within the TTL and keeps separate sessions and tenants apart", async () => {
    const load = vi.fn(async (v: string) => v);
    await expect(cached("authz:s1:tA", ["session:s1"], () => load("A1"))).resolves.toBe("A1");
    await expect(cached("authz:s1:tA", ["session:s1"], () => load("A2"))).resolves.toBe("A1");
    await expect(cached("authz:s1:tB", ["session:s1"], () => load("B1"))).resolves.toBe("B1");
    await expect(cached("authz:s2:tA", ["session:s2"], () => load("S2"))).resolves.toBe("S2");
    expect(load).toHaveBeenCalledTimes(3);
  });

  it("shares one load between concurrent misses (single-flight)", async () => {
    let calls = 0;
    const load = () => new Promise<number>((resolve) => { calls += 1; setTimeout(() => resolve(calls), 5); });
    const results = await Promise.all([cached("sf", [], load), cached("sf", [], load), cached("sf", [], load)]);
    expect(calls).toBe(1);
    expect(results).toEqual([1, 1, 1]);
  });

  it("expires after the TTL and drops a session on sign-out", async () => {
    vi.useFakeTimers();
    await cached("k", ["session:s1"], async () => "old", 1_000);
    vi.advanceTimersByTime(1_001);
    await expect(cached("k", ["session:s1"], async () => "new", 1_000)).resolves.toBe("new");
    invalidate("session:s1");
    await expect(cached("k", ["session:s1"], async () => "fresh", 1_000)).resolves.toBe("fresh");
    vi.useRealTimers();
  });
});
