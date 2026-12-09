import { describe, expect, it } from "vitest";
import { KPI_ICON_CAP, kpiFigureFor, kpiSplit } from "./kpi-figure";

describe("kpiFigureFor", () => {
  it("draws nothing without a value", () => {
    expect(kpiFigureFor({ value: null })).toEqual({ kind: "none" });
    expect(kpiFigureFor({ value: Number.NaN })).toEqual({ kind: "none" });
  });
  it("turns a percentage into a clamped ring", () => {
    expect(kpiFigureFor({ value: 42.5, unit: "%" })).toEqual({ kind: "ring", fraction: 0.425 });
    expect(kpiFigureFor({ value: 140, unit: "%" })).toEqual({ kind: "ring", fraction: 1, over: expect.closeTo(0.4) });
    expect(kpiFigureFor({ value: 100, unit: "%" })).toEqual({ kind: "ring", fraction: 1 });
    expect(kpiFigureFor({ value: 350, unit: "%" })).toEqual({ kind: "ring", fraction: 1, over: 1 });
    expect(kpiFigureFor({ value: 70, unit: "/100" })).toEqual({ kind: "ring", fraction: 0.7 });
  });
  it("fills icons in proportion to a known whole", () => {
    expect(kpiFigureFor({ value: 30, of: 120, glyph: "person" })).toEqual({ kind: "icons", glyph: "person", filled: 3, total: KPI_ICON_CAP, overflow: false });
  });
  it("fills at least one icon for a small non-zero part", () => {
    expect(kpiFigureFor({ value: 3, of: 90 })).toMatchObject({ filled: 1 });
    expect(kpiFigureFor({ value: 0, of: 90 })).toMatchObject({ filled: 0 });
  });
  it("draws one icon per unit for a small count and caps a large one", () => {
    expect(kpiFigureFor({ value: 4 })).toMatchObject({ kind: "icons", filled: 4, total: 4, overflow: false });
    expect(kpiFigureFor({ value: 0 })).toMatchObject({ kind: "icons", filled: 0, total: 1 });
    expect(kpiFigureFor({ value: 250 })).toMatchObject({ filled: KPI_ICON_CAP, total: KPI_ICON_CAP, overflow: true });
  });
  it("does not invent a shape for other units", () => {
    expect(kpiFigureFor({ value: 3.5, unit: "h" })).toEqual({ kind: "none" });
  });
});

describe("kpiSplit", () => {
  it("returns nothing when every count is zero", () => {
    expect(kpiSplit([["a", 0]])).toEqual({ kind: "none" });
  });
  it("orders segments by size and folds the tail into one remainder", () => {
    const figure = kpiSplit([["a", 1], ["b", 5], ["c", 3], ["d", 2], ["e", 1]]);
    expect(figure.kind).toBe("split");
    if (figure.kind !== "split") return;
    expect(figure.segments.map((s) => s.key)).toEqual(["b", "c", "d", null]);
    expect(figure.segments.at(-1)?.count).toBe(2);
    expect(figure.segments.reduce((sum, s) => sum + s.fraction, 0)).toBeCloseTo(1);
  });
  it("shows a single category as an icon run, not a one-segment bar", () => {
    expect(kpiSplit([["regular", 90]])).toEqual(kpiFigureFor({ value: 90, glyph: "person" }));
    expect(kpiSplit([["regular", 90]]).kind).toBe("icons");
  });
  it("keeps every segment when only one more than the cap exists", () => {
    const figure = kpiSplit([["a", 1], ["b", 1], ["c", 1], ["d", 1]]);
    expect(figure.kind === "split" && figure.segments.every((s) => s.key !== null)).toBe(true);
  });
});
