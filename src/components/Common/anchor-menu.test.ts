import { describe, expect, it } from "vitest";
import { anchorMenu } from "./anchor-menu";

const viewport = { width: 1440, height: 900 };
const menu = { width: 200, height: 170 };
const base = { offset: 6, margin: 12, viewport, menu };

describe("anchorMenu", () => {
  it("opens below the trigger, aligned to its end edge", () => {
    expect(anchorMenu({ ...base, trigger: { top: 370, bottom: 408, left: 1313, right: 1394 } })).toEqual({ top: 414, left: 1194 });
  });
  it("aligns to the left edge in RTL", () => {
    expect(anchorMenu({ ...base, rtl: true, trigger: { top: 370, bottom: 408, left: 300, right: 380 } })).toEqual({ top: 414, left: 300 });
  });
  it("flips above when there is no room below", () => {
    expect(anchorMenu({ ...base, trigger: { top: 800, bottom: 838, left: 600, right: 680 } })).toEqual({ top: 624, left: 480 });
  });
  it("slides inward instead of crossing a side edge", () => {
    expect(anchorMenu({ ...base, trigger: { top: 10, bottom: 48, left: 0, right: 60 } }).left).toBe(12);
    expect(anchorMenu({ ...base, rtl: true, trigger: { top: 10, bottom: 48, left: 1400, right: 1440 } }).left).toBe(1228);
  });
  it("stays inside a viewport too short for either side", () => {
    const pos = anchorMenu({ ...base, viewport: { width: 390, height: 300 }, trigger: { top: 100, bottom: 138, left: 300, right: 378 } });
    expect(pos.top).toBe(118);
    expect(pos.left).toBe(178);
  });
});
