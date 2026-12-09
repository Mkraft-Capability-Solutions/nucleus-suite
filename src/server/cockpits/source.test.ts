import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { errorCode, hasFailedSource, source } = await import("./source");

describe("cockpit feed envelope", () => {
  it("regression: a throwing feed is marked failed and logged with its code only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const feed = await source(async () => { throw Object.assign(new Error("relation missing"), { code: "42P01" }); }, [] as string[], "People Core directory");
    expect(feed).toMatchObject({ available: false, failed: true, value: [] });
    expect(warn).toHaveBeenCalledWith(JSON.stringify({ event: "cockpit_source_failed", origin: "People Core directory", code: "42P01" }));
    warn.mockRestore();
  });

  it("keeps a resolved feed available and unmarked", async () => {
    expect(await source(async () => 3, 0)).toEqual({ value: 3, available: true, origin: undefined });
  });

  it("names errors without personal data", () => {
    expect(errorCode({ status: 403 })).toBe("HTTP_403");
    expect(errorCode(new TypeError("x"))).toBe("TypeError");
    expect(errorCode("boom")).toBe("UNKNOWN");
  });

  it("finds a failed feed anywhere in a payload", () => {
    expect(hasFailedSource({ kpis: { a: { value: 1, available: true } }, unavailableSources: [] })).toBe(false);
    expect(hasFailedSource({ unavailableSources: [{ name: "x", message: "m", failed: true }] })).toBe(true);
    expect(hasFailedSource({ feeds: { a: { value: null, available: false, failed: true } } })).toBe(true);
  });
});
