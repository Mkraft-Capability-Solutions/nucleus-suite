import { chromium } from "@playwright/test";
import fs from "node:fs";
const out = process.argv[2]; const theme = process.argv[3] || "light";
const nav = JSON.parse(fs.readFileSync("src/config/ui/navigation.catalog.json", "utf8"));
const pages = nav.domains.flatMap((d) => (d.groups || []).flatMap((g) => (g.items || []).map((i) => ({ domain: d.id, id: i.id, tab: i.targetTab, label: i.label }))));
const b = await chromium.launch();
const ctx = await b.newContext({ storageState: "reports/.auth/superadmin.json", viewport: { width: 1440, height: 1000 } });
await ctx.addInitScript((t) => { try { localStorage.setItem("nucleus_wake_word", "off"); localStorage.setItem("nucleus_appearance_v2", t); } catch {} }, theme);
const p = await ctx.newPage(); const results = [];
for (const pg of pages) {
  await p.goto("http://localhost:9000/workspace", { waitUntil: "domcontentloaded" }).catch(() => {});
  await p.evaluate((x) => { const c = /^s(10|[1-9])$/i.test(x.id) ? x.id.toUpperCase() : undefined; sessionStorage.setItem("nucleus_nav_state", JSON.stringify({ activeDomain: x.domain, activeSubFeature: x.id, activeTab: x.tab, ...(c ? { activeConsole: c } : {}) })); }, pg);
  await p.reload({ waitUntil: "domcontentloaded" }).catch(() => {});
  await p.locator('header[role="banner"]').waitFor({ timeout: 60000 }).catch(() => {}); await p.waitForTimeout(5000);
  const hits = await p.evaluate(() => {
    const lum = (c) => { const m = c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/); if (!m) return null; const a = m[4] === undefined ? 1 : +m[4]; if (a < 0.5) return null; const [r, g, bl] = [m[1], m[2], m[3]].map((v) => { v = +v / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
    const out = [];
    for (const el of document.querySelectorAll("body *")) {
      const r = el.getBoundingClientRect(); if (r.width < 200 || r.height < 24 || r.bottom < 0 || r.top > innerHeight * 3) continue;
      if (el.tagName === "BUTTON" || el.closest("button")) continue;
      const L = lum(getComputedStyle(el).backgroundColor); if (L === null || L > 0.12) continue;
      out.push(`${el.tagName}.${String(el.className).split(" ")[0].split("__").pop()} ${Math.round(r.width)}x${Math.round(r.height)} ${getComputedStyle(el).backgroundColor}`);
    }
    return out;
  }).catch(() => ["(page error)"]);
  if (hits.length) { results.push({ page: `${pg.domain}/${pg.id}`, hits: hits.slice(0, 4) }); await p.screenshot({ path: `${out}/dark-${pg.id}.png` }); }
}
fs.writeFileSync(`${out}/dark-report.json`, JSON.stringify(results, null, 1));
console.log(`${results.length} of ${pages.length} screens have dark regions in ${theme}`);
await b.close();
