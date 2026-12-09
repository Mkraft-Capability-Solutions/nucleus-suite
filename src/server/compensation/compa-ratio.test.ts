import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: () => null }));
vi.mock("@/server/organization/service", () => ({ canSeeCompensation: () => true }));
vi.mock("@/server/platform/access", () => ({ enforce: () => undefined, tenantTx: async () => [[]] }));

const { bandMidpoint, summariseCompa } = await import("./compa-ratio");

describe("bandMidpoint", () => {
  it("prefers an explicit midpoint", () => {
    expect(bandMidpoint({ mid_minor: 100, min_minor: 10, max_minor: 20 })).toBe(100);
  });

  it("falls back to the centre of min and max", () => {
    expect(bandMidpoint({ min_minor: 80, max_minor: 120 })).toBe(100);
  });

  it("returns null for a band without usable figures", () => {
    expect(bandMidpoint({ min_minor: 0, max_minor: 0 })).toBeNull();
    expect(bandMidpoint({ min_minor: 120, max_minor: 80 })).toBeNull();
    expect(bandMidpoint({})).toBeNull();
  });
});

describe("summariseCompa", () => {
  it("returns a null average, not zero, when nothing can be measured", () => {
    expect(summariseCompa([])).toEqual({ averagePercent: null, employees: 0, points: [] });
  });

  it("averages basic over band midpoint as a percentage", () => {
    const result = summariseCompa([
      { department: "Finance", basicMinor: 90, midMinor: 100, rating: 3 },
      { department: "Finance", basicMinor: 110, midMinor: 100, rating: 5 },
    ]);
    expect(result.averagePercent).toBe(100);
    expect(result.points).toEqual([{ department: "Finance", compaPercent: 100, rating: 4, employees: 2 }]);
  });

  it("leaves out departments with no rated employee from the plot but keeps them in the average", () => {
    const result = summariseCompa([
      { department: "Stores", basicMinor: 80, midMinor: 100, rating: null },
      { department: "Quality", basicMinor: 120, midMinor: 100, rating: 4 },
    ]);
    expect(result.averagePercent).toBe(100);
    expect(result.points.map((point) => point.department)).toEqual(["Quality"]);
  });
});
