import fs from "node:fs";
import path from "node:path";
import { test } from "@playwright/test";
import { REPO_ROOT, roleFromProject } from "../support/nucleus";

/**
 * NS-DATA-001 · Data coverage sweep (read-only).
 *
 * Opens every destination of the navigation catalog and records, per screen, every API read that came back
 * empty: an empty `data` / `data.items` array, a zero `total`, an `available: false` source envelope or a
 * non-empty `unavailableSources` list. Writes reports/NUCLEUS_SUITE_data_coverage.json so the seeding and
 * the screens can be fixed from facts rather than guesses. Run as one role project, e.g.
 *   NUCLEUS_BASE_URL=http://localhost:3100 npx playwright test -c playwright.nucleus.config.ts tests/ui/data_coverage.spec.ts --project superadmin --no-deps
 */
type NavItem = { id: string; label: string; targetTab: string };
type Catalog = { domains: Array<{ id: string; groups: Array<{ items: NavItem[] }> }> };

const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "src", "config", "ui", "navigation.catalog.json"), "utf8")) as Catalog;
const PAGES = catalog.domains.flatMap((domain) => domain.groups.flatMap((group) => group.items.map((item) => ({ domain: domain.id, item }))));

type Finding = { endpoint: string; status: number; reason: string };

/** Lists the empty-data signals inside one JSON body (depth-limited walk). */
function emptySignals(body: unknown): string[] {
  const signals: string[] = [];
  const walk = (value: unknown, trail: string, depth: number) => {
    if (depth > 4 || value === null || typeof value !== "object") return;
    if (Array.isArray(value)) return;
    const record = value as Record<string, unknown>;
    for (const [key, child] of Object.entries(record)) {
      const at = trail ? `${trail}.${key}` : key;
      if (Array.isArray(child) && child.length === 0 && /^(data|items|rows|records|results|points|nodes|series|values|entries)$/.test(key)) signals.push(`${at}=[]`);
      if (key === "total" && child === 0) signals.push(`${at}=0`);
      if (key === "available" && child === false) signals.push(`${trail || "root"} unavailable: ${String(record.message ?? record.reason ?? "").slice(0, 160)}`);
      if (key === "unavailableSources" && Array.isArray(child) && child.length > 0) signals.push(`${at}: ${child.map((entry) => (entry as { name?: string }).name).join(",")}`);
      walk(child, at, depth + 1);
    }
  };
  if (Array.isArray(body) && body.length === 0) signals.push("[]");
  walk(body, "", 0);
  return signals;
}

test("NS-DATA-001 every screen's API reads return data", async ({ page }, testInfo) => {
  test.setTimeout(PAGES.length * 45_000);
  const role = roleFromProject(testInfo.project.name) ?? "UNKNOWN";
  const report: Array<{ page: string; label: string; empty: Finding[]; errors: Finding[]; calls: number; visibleEmpty: string[]; tableRows: number; tables: number; signedOut: boolean }> = [];
  const shots = path.join(REPO_ROOT, "reports", "coverage", role.toLowerCase());
  fs.mkdirSync(shots, { recursive: true });
  let current: Finding[] = [];
  let errors: Finding[] = [];
  let calls = 0;
  const inflight = new Set<string>();
  page.on("request", (request) => { if (request.url().includes("/api/")) inflight.add(request.url()); });
  page.on("requestfinished", (request) => inflight.delete(request.url()));
  page.on("requestfailed", (request) => inflight.delete(request.url()));
  page.on("response", async (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/") || response.request().method() !== "GET") return;
    calls += 1;
    const endpoint = `${url.pathname}${url.search}`;
    if (response.status() >= 400) { errors.push({ endpoint, status: response.status(), reason: "http error" }); return; }
    if (!(response.headers()["content-type"] ?? "").includes("json")) return;
    try {
      const signals = emptySignals(await response.json());
      for (const reason of signals) current.push({ endpoint, status: response.status(), reason });
    } catch {
      // Body already consumed or not JSON: nothing to classify.
    }
  });

  await page.goto("/workspace", { waitUntil: "domcontentloaded" });
  for (const { domain, item } of PAGES) {
    current = []; errors = []; calls = 0;
    await page.evaluate(({ activeDomain, activeSubFeature, activeTab }) => {
      const activeConsole = /^s(10|[1-9])$/i.test(activeSubFeature) ? activeSubFeature.toUpperCase() : undefined;
      sessionStorage.setItem("nucleus_nav_state", JSON.stringify({ activeDomain, activeSubFeature, activeTab, ...(activeConsole ? { activeConsole } : {}) }));
      localStorage.setItem("nucleus_wake_word", "off");
    }, { activeDomain: domain, activeSubFeature: item.id, activeTab: item.targetTab });
    await page.reload({ waitUntil: "domcontentloaded" });
    const settleBy = Date.now() + Number(process.env.NUCLEUS_SETTLE_MS ?? 20_000);
    let quietSince = Date.now();
    while (Date.now() < settleBy) {
      if (inflight.size > 0) quietSince = Date.now();
      else if (Date.now() - quietSince >= 1_200) break;
      await page.waitForTimeout(150);
    }
    const visibleEmpty = await page.evaluate(() => {
      const main = document.querySelector("main") ?? document.body;
      const text = (main as HTMLElement).innerText;
      return [...new Set((text.match(/[^\n]*(no records|no data|nothing to show|not available|no results|0 pending|is empty|not configured|no items)[^\n]*/gi) ?? []).map((line) => line.trim().slice(0, 140)))].slice(0, 12);
    });
    const rendered = await page.evaluate(() => {
      const main = document.querySelector("main") ?? document.body;
      return { tables: main.querySelectorAll("table").length, rows: main.querySelectorAll("table tbody tr, [role='row']").length };
    });
    const signedOut = /\/login(\?|$)/.test(page.url());
    await page.screenshot({ path: path.join(shots, `${domain}-${item.id}.png`) });
    report.push({ page: `${domain}/${item.id}`, label: item.label, empty: current, errors, calls, visibleEmpty, tableRows: rendered.rows, tables: rendered.tables, signedOut });
    if (signedOut) await page.goto("/workspace", { waitUntil: "domcontentloaded" });
  }

  const out = path.join(REPO_ROOT, "reports", `NUCLEUS_SUITE_data_coverage_${role.toLowerCase()}.json`);
  fs.writeFileSync(out, JSON.stringify({ generatedAt: new Date().toISOString(), role, pages: report }, null, 2));
  testInfo.annotations.push({ type: "report", description: out });
});
