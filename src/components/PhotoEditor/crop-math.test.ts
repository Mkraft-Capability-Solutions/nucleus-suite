import { describe, expect, it } from "vitest";
import {
  acceptedMimes, applyRatio, clampRect, coverScale, initialCrop, initialsOf, isEditableImage, hueSlot, MIN_CROP, moveRect, normaliseQuarter, nudgeFor,
  orientedSize, outputSize, pickOutputMime, renameFor, resizeRect, zoomOf, zoomRect,
} from "./crop-math";

const landscape = { width: 2000, height: 1000 };
const pxRatio = (rect: { w: number; h: number }, frame: { width: number; height: number }) => (rect.w * frame.width) / (rect.h * frame.height);

describe("orientation", () => {
  it("normalises quarter turns and swaps sides on odd turns", () => {
    expect(normaliseQuarter(-1)).toBe(3);
    expect(normaliseQuarter(5)).toBe(1);
    expect(orientedSize(landscape, 1)).toEqual({ width: 1000, height: 2000 });
    expect(orientedSize(landscape, 2)).toEqual(landscape);
  });
  it("needs no extra scale at 0° and covers the frame when straightened", () => {
    expect(coverScale(landscape, 0)).toBeCloseTo(1);
    const s = coverScale({ width: 100, height: 100 }, 45);
    expect(s).toBeCloseTo(Math.SQRT2);
  });
});

describe("crop", () => {
  it("starts with the largest centred crop for a ratio", () => {
    const square = initialCrop(landscape, 1);
    expect(pxRatio(square, landscape)).toBeCloseTo(1);
    expect(square.h).toBeCloseTo(1);
    expect(square.x).toBeCloseTo(0.25);
    expect(initialCrop(landscape, null)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
  it("clamps inside the frame and to the minimum size", () => {
    expect(clampRect({ x: -1, y: 2, w: 0, h: 3 })).toEqual({ x: 0, y: 0, w: MIN_CROP, h: 1 });
    expect(moveRect({ x: 0.5, y: 0.5, w: 0.4, h: 0.4 }, 1, 1)).toEqual({ x: 0.6, y: 0.6, w: 0.4, h: 0.4 });
  });
  it("re-fits to a ratio around the centre", () => {
    const wide = applyRatio({ x: 0.25, y: 0, w: 0.5, h: 1 }, 16 / 9, landscape);
    expect(pxRatio(wide, landscape)).toBeCloseTo(16 / 9);
    expect(wide.x + wide.w / 2).toBeCloseTo(0.5);
  });
  it("resizes freely from a corner and keeps the ratio when locked", () => {
    const free = resizeRect({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, "se", 0.1, 0.2, null, landscape);
    expect(free.w).toBeCloseTo(0.6);
    expect(free.h).toBeCloseTo(0.7);
    const start = initialCrop(landscape, 4 / 5);
    const locked = resizeRect({ ...start, x: 0.3, w: start.w / 2, h: start.h / 2 }, "e", 0.05, 0, 4 / 5, landscape);
    expect(pxRatio(locked, landscape)).toBeCloseTo(4 / 5);
    expect(locked.x).toBeCloseTo(0.3);
  });
  it("never lets a locked resize leave the frame", () => {
    const r = resizeRect({ x: 0.5, y: 0.5, w: 0.2, h: 0.4 }, "se", 5, 5, 1, landscape);
    expect(r.x + r.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(r.y + r.h).toBeLessThanOrEqual(1 + 1e-9);
    expect(pxRatio(r, landscape)).toBeCloseTo(1);
  });
  it("zooms around the centre and reports the zoom back", () => {
    const base = initialCrop(landscape, 1);
    const zoomed = zoomRect(base, 2, 1, landscape);
    expect(zoomed.w).toBeCloseTo(base.w / 2);
    expect(zoomed.x + zoomed.w / 2).toBeCloseTo(0.5);
    expect(zoomOf(zoomed, 1, landscape)).toBeCloseTo(2);
    expect(zoomOf(base, 1, landscape)).toBeCloseTo(1);
  });
  it("maps arrow keys to nudges", () => {
    expect(nudgeFor("ArrowLeft", false)).toEqual({ dx: -0.01, dy: 0 });
    expect(nudgeFor("ArrowDown", true)?.dy).toBeCloseTo(0.1);
    expect(nudgeFor("Enter", false)).toBeNull();
  });
});

describe("output", () => {
  it("caps the longest side and never upscales", () => {
    expect(outputSize({ width: 4000, height: 3000 }, 1024)).toEqual({ width: 1024, height: 768 });
    expect(outputSize({ width: 300, height: 200 }, 1024)).toEqual({ width: 300, height: 200 });
  });
  it("chooses an encoding the destination accepts", () => {
    expect(pickOutputMime("image/png,image/jpeg,image/webp")).toBe("image/webp");
    expect(pickOutputMime("application/pdf,image/png,image/jpeg")).toBe("image/jpeg");
    expect(pickOutputMime(".pdf,.png")).toBe("image/png");
    expect(pickOutputMime("application/pdf")).toBeNull();
    expect(pickOutputMime(undefined)).toBe("image/webp");
    expect(acceptedMimes("application/pdf,image/png,image/jpeg")).toEqual(["image/jpeg", "image/png"]);
    expect(acceptedMimes("image/*")).toEqual(["image/webp", "image/jpeg", "image/png"]);
  });
  it("renames to the new extension", () => {
    expect(renameFor("IMG_0001.HEIC", "image/webp")).toBe("IMG_0001.webp");
    expect(renameFor("scan", "image/jpeg")).toBe("scan.jpg");
  });
  it("only edits raster images", () => {
    expect(isEditableImage("image/jpeg")).toBe(true);
    expect(isEditableImage("image/svg+xml")).toBe(false);
    expect(isEditableImage("application/pdf")).toBe(false);
  });
});

describe("initials avatar", () => {
  it("takes first and last initials", () => {
    expect(initialsOf("asha  rao kumar")).toBe("AK");
    expect(initialsOf("Ravi")).toBe("R");
    expect(initialsOf("")).toBe("");
  });
  it("picks a stable hue slot within range", () => {
    const slot = hueSlot("Asha Rao", 8);
    expect(slot).toBe(hueSlot("Asha Rao", 8));
    expect(slot).toBeGreaterThanOrEqual(1);
    expect(slot).toBeLessThanOrEqual(8);
  });
});
