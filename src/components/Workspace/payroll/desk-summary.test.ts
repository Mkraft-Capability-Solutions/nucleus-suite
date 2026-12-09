import { describe, expect, it } from "vitest";
import { tripDays, usedShare } from "./desk-summary";

describe("tripDays", () => {
  it("counts both ends and rejects incomplete or reversed dates", () => {
    expect(tripDays("2026-03-01", "2026-03-01")).toBe(1);
    expect(tripDays("2026-02-27", "2026-03-02")).toBe(4);
    expect(tripDays("2026-03-02", "2026-03-01")).toBeNull();
    expect(tripDays("", "2026-03-01")).toBeNull();
  });
});

describe("usedShare", () => {
  it("returns the share of a positive ceiling only", () => {
    expect(usedShare(50, 200)).toBe(0.25);
    expect(usedShare(50, 0)).toBeNull();
    expect(usedShare(null, 100)).toBeNull();
  });
});
