import { expect, test } from "@playwright/test";
import { roleFromProject, roleReady } from "../support/nucleus";

/**
 * NS-HDR-001…009 — the workspace header at nine widths: no two controls overlap, nothing leaves
 * the header or the viewport, no horizontal page scroll, and every header button is 40px tall.
 */
const WIDTHS = [1728, 1440, 1280, 1100, 1024, 800, 600, 390, 360];

test.describe("Header responsiveness", () => {
  for (const [index, width] of WIDTHS.entries()) {
    test(`NS-HDR-${String(index + 1).padStart(3, "0")} header fits at ${width}px`, async ({ page }, testInfo) => {
      test.skip(roleFromProject(testInfo.project.name) !== "SUPERADMIN" || !roleReady("SUPERADMIN"), "runs as the super admin");
      await page.addInitScript(() => { try { localStorage.setItem("nucleus_wake_word", "off"); } catch { /* storage unavailable */ } });
      await page.setViewportSize({ width, height: width < 700 ? 844 : 900 });
      await page.goto("/workspace", { waitUntil: "domcontentloaded" });
      await expect(page.locator('header[role="banner"]')).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(1500);
      const report = await page.evaluate(() => {
        const header = document.querySelector('header[role="banner"]')!;
        const shown = (el: Element) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return s.display !== "none" && s.visibility !== "hidden" && r.width > 2 && r.height > 2; };
        const boxes = [...header.querySelectorAll("button, input, a[href]")]
          .filter((el) => shown(el) && !el.closest('[role="menu"]') && el.getBoundingClientRect().top < 70)
          .map((el) => ({ el, r: el.getBoundingClientRect(), name: (el.getAttribute("aria-label") || el.textContent || "").trim().slice(0, 30) }));
        const overlaps: string[] = [];
        for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i]!, b = boxes[j]!;
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          if (Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left) > 2 && Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.top, b.r.top) > 2) overlaps.push(`${a.name} × ${b.name}`);
        }
        const hb = header.getBoundingClientRect();
        const outside = boxes.filter((x) => x.r.right > window.innerWidth + 1 || x.r.left < -1 || x.r.bottom > hb.bottom + 1).map((x) => x.name);
        const badHeights = boxes.filter((x) => x.el.tagName === "BUTTON" && Math.round(x.r.height) !== 40 && x.r.height > 24).map((x) => `${x.name}:${Math.round(x.r.height)}`);
        return { overlaps, outside, badHeights, pageScroll: document.documentElement.scrollWidth > window.innerWidth };
      });
      await page.screenshot({ path: testInfo.outputPath(`header-${width}.png`), clip: { x: 0, y: 0, width, height: 80 } });
      expect(report.overlaps, "no overlapping header controls").toEqual([]);
      expect(report.outside, "every control inside the header and viewport").toEqual([]);
      expect(report.badHeights, "every header button is 40px tall").toEqual([]);
      expect(report.pageScroll, "no horizontal page scroll").toBe(false);
    });
  }
});
