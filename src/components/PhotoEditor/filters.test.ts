import { describe, expect, it } from "vitest";
import { applyAdjustments, cssFilter, isNeutral, NEUTRAL_ADJUSTMENTS, saturateMatrix } from "./filters";

const pixel = (r: number, g: number, b: number, a = 255) => new Uint8ClampedArray([r, g, b, a]);

describe("filters", () => {
  it("leaves pixels untouched when neutral", () => {
    const data = pixel(10, 120, 240);
    expect(isNeutral(NEUTRAL_ADJUSTMENTS)).toBe(true);
    expect(cssFilter(NEUTRAL_ADJUSTMENTS)).toBe("none");
    expect([...applyAdjustments(data, NEUTRAL_ADJUSTMENTS)]).toEqual([10, 120, 240, 255]);
  });
  it("builds the same CSS filter order the export uses", () => {
    expect(cssFilter({ brightness: 120, contrast: 90, saturation: 0 })).toBe("brightness(120%) contrast(90%) saturate(0%)");
  });
  it("brightens and clamps", () => {
    expect([...applyAdjustments(pixel(100, 200, 250), { ...NEUTRAL_ADJUSTMENTS, brightness: 150 })]).toEqual([150, 255, 255, 255]);
  });
  it("contrast pivots around mid-grey", () => {
    const [r, g] = applyAdjustments(pixel(64, 192, 128), { ...NEUTRAL_ADJUSTMENTS, contrast: 200 });
    expect(r).toBe(0);
    expect(g).toBe(255);
    expect(applyAdjustments(pixel(128, 0, 255), { ...NEUTRAL_ADJUSTMENTS, contrast: 0 })[0]).toBe(128);
  });
  it("zero saturation produces grey and keeps alpha", () => {
    const [r, g, b, a] = applyAdjustments(pixel(200, 50, 10, 77), { ...NEUTRAL_ADJUSTMENTS, saturation: 0 });
    expect(r).toBe(g);
    expect(g).toBe(b);
    expect(a).toBe(77);
  });
  it("saturation matrix is identity at 1", () => {
    const m = saturateMatrix(1);
    [0, 4, 8].forEach((i) => expect(m[i]).toBeCloseTo(1));
    [1, 2, 3, 5, 6, 7].forEach((i) => expect(m[i]).toBeCloseTo(0));
  });
});
