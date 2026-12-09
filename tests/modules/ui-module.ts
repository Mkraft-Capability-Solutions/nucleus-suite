import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { REPO_ROOT, ROLES, appendLog, roleFromProject, roleReady } from "../support/nucleus";

/**
 * Module-wise UI verification (step 9). Visits every destination of the navigation catalog (src/config/ui/navigation.catalog.json, the same source the
 * left nav and scripts/nav/build-left-nav-mockup.py read) as each role. The workspace restores its view from the
 * `nucleus_nav_state` session entry, so each page is opened by seeding that entry and reloading /workspace.
 */
type NavItem = { id: string; label: string; targetTab: string };
type Catalog = { domains: Array<{ id: string; label: string; groups: Array<{ heading: string; items: NavItem[] }> }> };

const catalog = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "src", "config", "ui", "navigation.catalog.json"), "utf8")) as Catalog;
const PAGES = catalog.domains.flatMap((domain) =>
  domain.groups.flatMap((group) => group.items.map((item) => ({ domain: domain.id, item, slug: `${domain.id}-${item.id}`.toUpperCase().replace(/[^A-Z0-9]+/g, "_") }))),
);

const FORBIDDEN_TEXT = [/is not connected to a database store/i, /No record store/i, /Something went wrong/i, /\bundefined\b/, /\bNaN\b/];

/** The test modules (docs/artifacts NUCLEUS_SUITE_TC_<NN>_<MODULE>.docx follow the same keys). */
export const MODULES = {
  RECRUITMENT: "Recruitment & Offers",
  CORE_HR: "Core HR & Organisation",
  ATTENDANCE_LEAVE: "Attendance, Shifts & Leave",
  PAYROLL_LOANS: "Payroll, Loans & Finance",
  PERFORMANCE: "Performance, Learning & Recognition",
  EXIT_OFFBOARDING: "Exit & Offboarding",
  DASHBOARDS: "Consoles & Dashboards",
  WORKFORCE_OPS: "Workforce Operations",
  ANALYTICS_HELPDESK: "Analytics, Assistant & Helpdesk",
  PLATFORM_COMPLIANCE: "Platform, Compliance & Integrations",
} as const;
export type ModuleKey = keyof typeof MODULES;

/** One home module per screen, from its menu domain and id. */
export function moduleOf(domain: string, id: string): ModuleKey {
  if (/clearance|resignation|exit|full_and_final|fnf/.test(id)) return "EXIT_OFFBOARDING";
  if (/talent_ats|requisition|referral|candidate|interview|offer/.test(id)) return "RECRUITMENT";
  if (/attendance|leave|check_in|gate_pass|overtime|shift|roster|comp_off|compensatory|holiday|timesheet|regulari/.test(id)) return "ATTENDANCE_LEAVE";
  if (domain === "payroll_finance") return "PAYROLL_LOANS";
  if (/performance|learning|skills|succession|mobility|recognition/.test(id)) return "PERFORMANCE";
  if (domain === "dashboard") return "DASHBOARDS";
  if (domain === "workforce_ops") return "WORKFORCE_OPS";
  if (domain === "analytics_ai") return "ANALYTICS_HELPDESK";
  if (domain === "platform" || /announcement/.test(id)) return "PLATFORM_COMPLIANCE";
  return "CORE_HR";
}


const LOG = "09_ui_failures.log";

/** Registers the page checks of one module for every role. Each role project greps its own NS-UI-<ROLE>- titles. */
export function defineModuleSuite(moduleKey: ModuleKey): void {
  const pages = PAGES.filter((page) => moduleOf(page.domain, page.item.id) === moduleKey);
  test.describe(`${MODULES[moduleKey]} (${pages.length} screens)`, () => {
  for (const role of ROLES) for (const { domain, item, slug } of pages) {
  test(`NS-UI-${role}-${moduleKey}-${slug} ${item.label}`, async ({ page }, testInfo) => {
    test.skip(roleFromProject(testInfo.project.name) !== role, "other role project");
    test.skip(!roleReady(role), `${role} credentials not provided or sign-in failed`);

    const issues: Array<{ issue: string; api?: string }> = [];
    const forbidden: string[] = [];
    page.on("pageerror", (error) => issues.push({ issue: `pageerror: ${error.message.slice(0, 200)}` }));
    page.on("console", (message) => {
      // The browser's own "Failed to load resource" line duplicates the response check below.
      if (message.type() === "error" && !/^Failed to load resource/.test(message.text())) issues.push({ issue: `console: ${message.text().slice(0, 200)}` });
    });
    // In-flight API calls, so "settled" means the screen's own requests finished (polling never goes idle).
    const inflight = new Set<string>();
    const isApi = (url: string) => url.includes("/api/") && !url.includes("/stream");
    page.on("request", (request) => { if (isApi(request.url())) inflight.add(`${request.method()} ${request.url()}`); });
    page.on("requestfinished", (request) => inflight.delete(`${request.method()} ${request.url()}`));
    page.on("requestfailed", (request) => inflight.delete(`${request.method()} ${request.url()}`));
    page.on("response", (response) => {
      const url = response.url();
      if (!url.includes("/api/")) return;
      const status = response.status();
      if (status >= 500) issues.push({ issue: "api 5xx", api: `${new URL(url).pathname} ${status}` });
      if (status === 403) forbidden.push(new URL(url).pathname);
    });

    await page.goto("/workspace", { waitUntil: "domcontentloaded" });
    await page.evaluate(
      ({ activeDomain, activeSubFeature, activeTab }) => {
        const activeConsole = /^s(10|[1-9])$/i.test(activeSubFeature) ? activeSubFeature.toUpperCase() : undefined;
        sessionStorage.setItem("nucleus_nav_state", JSON.stringify({ activeDomain, activeSubFeature, activeTab, ...(activeConsole ? { activeConsole } : {}) }));
      },
      { activeDomain: domain, activeSubFeature: item.id, activeTab: item.targetTab },
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await page.waitForLoadState("load");
    // NUCLEUS_SETTLE_MS: how long a screen's own API calls may take (slow remote DB in local dev).
    const settleMs = Number(process.env.NUCLEUS_SETTLE_MS ?? 15_000);
    const settleBy = Date.now() + settleMs;
    let quietSince = Date.now();
    while (Date.now() < settleBy) {
      if (inflight.size > 0) quietSince = Date.now();
      else if (Date.now() - quietSince >= 800) break;
      await page.waitForTimeout(100);
    }
    if (inflight.size > 0) issues.push({ issue: `api calls still pending after ${Math.round(settleMs / 1000)}s`, api: [...inflight].slice(0, 3).map((key) => new URL(key.split(" ")[1]!).pathname).join(", ") });
    // A 403 is the correct answer for a role without the permission: it is recorded as evidence, not a
    // failure. The page still fails if the denial crashed it or broke it (page errors, 5xx, error text).
    if (forbidden.length > 0) testInfo.annotations.push({ type: "rbac-denied", description: [...new Set(forbidden)].join(", ") });
    expect(page.url(), "stays signed in").not.toMatch(/\/login(\?|$)/);

    const text = await page.locator("body").innerText();
    for (const pattern of FORBIDDEN_TEXT) {
      if (pattern.test(text)) issues.push({ issue: `visible text ${pattern}` });
    }
    await page.screenshot({ path: testInfo.outputPath(`${role}-${slug}.png`), fullPage: true });

    // Role expectation: a 403 is allowed only when it is handled (no crash, no 5xx, no error boundary).
    const expectation = forbidden.length > 0 ? `forbidden(${forbidden.length})` : "allowed";
    testInfo.annotations.push({ type: "access", description: expectation });
    for (const entry of issues) appendLog(LOG, `${role} | ${slug} ${item.label} | ${entry.issue} | ${entry.api ?? "-"} | ${expectation}`);
    expect(issues, issues.map((entry) => `${entry.issue} ${entry.api ?? ""}`).join("\n")).toEqual([]);
  });
}
  });
}
