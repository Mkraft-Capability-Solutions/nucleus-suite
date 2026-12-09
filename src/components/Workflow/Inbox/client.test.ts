import { describe, expect, it } from "vitest";
import { SOON_WINDOW_MS, slaTone } from "./client";

describe("inbox SLA badge", () => {
  const now = Date.parse("2026-11-29T10:00:00.000Z");
  it("classifies due times against an injected clock", () => {
    expect(slaTone(null, now)).toBe("none");
    expect(slaTone("not-a-date", now)).toBe("none");
    expect(slaTone("2026-11-29T09:59:00.000Z", now)).toBe("overdue");
    expect(slaTone(new Date(now + SOON_WINDOW_MS - 1).toISOString(), now)).toBe("soon");
    expect(slaTone(new Date(now + SOON_WINDOW_MS + 60_000).toISOString(), now)).toBe("ok");
  });
});
