import { chromium } from "@playwright/test";
const out = process.argv[2]; const themes = process.argv.slice(3);
const b = await chromium.launch();
for (const theme of themes) {
  const ctx = await b.newContext({ storageState: "reports/.auth/superadmin.json", viewport: { width: 1440, height: 1000 } });
  await ctx.addInitScript((t) => { try { localStorage.setItem("nucleus_wake_word", "off"); localStorage.setItem("nucleus_appearance_v2", t); sessionStorage.setItem("nucleus_nav_state", JSON.stringify({ activeDomain: "core_hr", activeSubFeature: "core_people", activeTab: "people_core" })); } catch {} }, theme);
  const p = await ctx.newPage(); await p.goto("http://localhost:9000/workspace", { waitUntil: "domcontentloaded" });
  await p.getByText(/75/).first().waitFor({ timeout: 120000 }).catch(() => {}); await p.waitForTimeout(2000);
  const dark = await p.evaluate(() => {
    const lum = (c) => { const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/); if (!m) return null; const a = m[4] === undefined ? 1 : +m[4]; if (a < 0.5) return null; const [r, g, bl] = [m[1], m[2], m[3]].map((v) => { v = +v / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
    const hits = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect(); if (r.width < 120 || r.height < 16 || r.bottom < 0 || r.top > innerHeight) continue;
      const L = lum(getComputedStyle(el).backgroundColor); if (L === null || L > 0.18) continue;
      if (el.closest('[class*="nextjs"], nextjs-portal')) continue;
      hits.push(`${el.tagName}.${String(el.className).split(" ")[0].split("__").pop()} ${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)} bg=${getComputedStyle(el).backgroundColor}`);
    }
    return { mode: document.documentElement.dataset.theme, appearance: document.documentElement.dataset.appearance, hits: hits.slice(0, 12), count: hits.length };
  });
  console.log(theme, JSON.stringify(dark));
  await p.screenshot({ path: `${out}/theme-${theme}.png` }); await ctx.close();
}
await b.close();
