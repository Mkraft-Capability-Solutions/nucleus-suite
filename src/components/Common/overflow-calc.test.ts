import { describe, expect, it } from "vitest";
import { computeOverflow } from "./overflow-calc";

const base = { gap: 8, moreWidth: 60, activeIndex: -1 };

describe("computeOverflow", () => {
  it("hides nothing when every item fits", () => {
    expect(computeOverflow({ ...base, widths: [100, 100, 100], available: 316 })).toEqual([]);
  });
  it("returns nothing for an empty row", () => {
    expect(computeOverflow({ ...base, widths: [], available: 0 })).toEqual([]);
  });
  it("moves trailing items into More, reserving room for the trigger", () => {
    // budget = 300 - 60 - 8 = 232 → two items (108 + 108 = 216 ≤ 240)
    expect(computeOverflow({ ...base, widths: [100, 100, 100, 100], available: 300 })).toEqual([2, 3]);
  });
  it("keeps the active item visible even when it sits at the end", () => {
    expect(computeOverflow({ ...base, widths: [100, 100, 100, 100], available: 300, activeIndex: 3 })).toEqual([1, 2]);
  });
  it("keeps the active item when it is already in the visible run", () => {
    expect(computeOverflow({ ...base, widths: [100, 100, 100, 100], available: 300, activeIndex: 1 })).toEqual([2, 3]);
  });
  it("hides everything when even one item cannot fit beside More", () => {
    expect(computeOverflow({ ...base, widths: [200, 200], available: 150 })).toEqual([0, 1]);
  });
  it("ignores an out-of-range active index", () => {
    expect(computeOverflow({ ...base, widths: [100, 100, 100], available: 200, activeIndex: 9 })).toEqual([1, 2]);
  });
});
