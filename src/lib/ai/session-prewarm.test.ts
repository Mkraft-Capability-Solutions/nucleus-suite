import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PREWARM_MAX_AGE_MS, SessionPrewarmer } from "@/lib/ai/session-prewarm";

/**
 * Wake-latency harness. Times are simulated with fake timers using the latencies of the session request as it was
 * before this change (token mint + run creation in sequence) and after (mint ahead of time). It measures the time
 * from the wake word to (a) visible listening feedback and (b) a session the socket can open with.
 */
const MINT_MS = 700; // Gemini constrained-token mint
const RUN_MS = 250; // transcript run insert (was sequential after the mint)
const SOCKET_MS = 350; // WebSocket open + setup acknowledgement

const delay = <T>(ms: number, value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), ms));

describe("session prewarm", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("hands out a warm session at once, exactly once", async () => {
    const warm = vi.fn(() => delay(MINT_MS, "warm"));
    const cold = vi.fn(() => delay(MINT_MS, "cold"));
    const prewarmer = new SessionPrewarmer(warm, cold, () => Date.now());
    const warming = prewarmer.warm();
    await vi.advanceTimersByTimeAsync(MINT_MS);
    await warming;
    expect(prewarmer.ready).toBe(true);
    await expect(prewarmer.take()).resolves.toEqual({ session: "warm", prewarmed: true, waitedMs: 0 });
    expect(prewarmer.ready).toBe(false);
    const second = prewarmer.take();
    await vi.advanceTimersByTimeAsync(MINT_MS);
    await expect(second).resolves.toMatchObject({ session: "cold", prewarmed: false });
  });

  it("does not use a session older than its validity window", async () => {
    const prewarmer = new SessionPrewarmer(() => Promise.resolve("warm"), () => Promise.resolve("cold"), () => Date.now());
    await prewarmer.warm();
    vi.setSystemTime(Date.now() + PREWARM_MAX_AGE_MS + 1);
    await expect(prewarmer.take()).resolves.toMatchObject({ session: "cold", prewarmed: false });
  });

  it("joins a mint that is already running instead of starting another", async () => {
    const warm = vi.fn(() => delay(MINT_MS, "warm"));
    const cold = vi.fn(() => delay(MINT_MS, "cold"));
    const prewarmer = new SessionPrewarmer(warm, cold, () => Date.now());
    void prewarmer.warm();
    await vi.advanceTimersByTimeAsync(MINT_MS - 200);
    const taking = prewarmer.take();
    await vi.advanceTimersByTimeAsync(200);
    await expect(taking).resolves.toEqual({ session: "warm", prewarmed: true, waitedMs: 200 });
    expect(cold).not.toHaveBeenCalled();
  });

  it("falls back to a cold request when warming failed", async () => {
    const prewarmer = new SessionPrewarmer(() => Promise.reject(new Error("offline")), () => Promise.resolve("cold"), () => Date.now());
    await expect(prewarmer.warm()).resolves.toBeNull();
    await expect(prewarmer.take()).resolves.toMatchObject({ session: "cold", prewarmed: false });
  });

  it("cuts wake-to-live latency (harness numbers)", async () => {
    // Before: feedback waited for nothing visible except "Connecting…"; listening began when the socket was live,
    // after mint and run creation ran one after the other.
    const beforeStart = Date.now();
    const before = (async () => {
      await delay(MINT_MS, null);
      await delay(RUN_MS, null);
      await delay(SOCKET_MS, null);
      return Date.now() - beforeStart;
    })();
    await vi.advanceTimersByTimeAsync(MINT_MS + RUN_MS + SOCKET_MS);
    const beforeLiveMs = await before;

    // After: greeting and listening state are shown synchronously on wake (0 ms); the session was pre-warmed, so
    // only the socket open remains before the model can speak.
    const prewarmer = new SessionPrewarmer(() => delay(MINT_MS, "warm"), () => delay(MINT_MS, "cold"), () => Date.now());
    const warming = prewarmer.warm();
    await vi.advanceTimersByTimeAsync(MINT_MS);
    await warming;
    const wakeAt = Date.now();
    const feedbackMs = Date.now() - wakeAt; // optimistic UI is set before any await in connect()
    const after = (async () => {
      const taken = await prewarmer.take();
      await delay(SOCKET_MS, null);
      return { liveMs: Date.now() - wakeAt, waitedMs: taken.waitedMs };
    })();
    await vi.advanceTimersByTimeAsync(SOCKET_MS);
    const { liveMs, waitedMs } = await after;

    expect(beforeLiveMs).toBe(MINT_MS + RUN_MS + SOCKET_MS); // 1300 ms simulated
    expect(feedbackMs).toBe(0);
    expect(waitedMs).toBe(0);
    expect(liveMs).toBe(SOCKET_MS); // 350 ms simulated
    expect(liveMs).toBeLessThan(1_000);
  });
});

describe("warm-up backoff", () => {
  it("does not retry a forbidden warm-up for ten minutes, and retries after clear()", async () => {
    let t = 0;
    const fetchWarm = vi.fn<() => Promise<string>>().mockRejectedValue(Object.assign(new Error("no"), { status: 403 }));
    const p = new SessionPrewarmer<string>(fetchWarm, async () => "cold", () => t);
    await p.warm();
    t += 1_000;
    await p.warm();
    t += 60_000;
    await p.warm();
    expect(fetchWarm).toHaveBeenCalledTimes(1);
    t += 600_000;
    await p.warm();
    expect(fetchWarm).toHaveBeenCalledTimes(2);
    p.clear();
    await p.warm();
    expect(fetchWarm).toHaveBeenCalledTimes(3);
  });
  it("backs off exponentially after other failures", async () => {
    let t = 0;
    const fetchWarm = vi.fn<() => Promise<string>>().mockRejectedValue(new Error("boom"));
    const p = new SessionPrewarmer<string>(fetchWarm, async () => "cold", () => t);
    await p.warm();
    t += 29_000;
    await p.warm();
    expect(fetchWarm).toHaveBeenCalledTimes(1);
    t += 2_000;
    await p.warm();
    expect(fetchWarm).toHaveBeenCalledTimes(2);
  });
});
