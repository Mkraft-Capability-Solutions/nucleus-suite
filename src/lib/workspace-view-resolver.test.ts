import { describe, expect, it } from "vitest";
import catalog from "@/config/ui/navigation.catalog.json";
import registry from "@/config/ui/lib.operational-module-registry.json";
import { isRenderableTab, resolveNavigationTarget, resolveWorkspaceTab } from "./workspace-view-resolver";
import { canViewNavigationItem } from "./navigation-access";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Item = { id: string; targetTab?: string; platformAdminOnly?: boolean };
const items: Item[] = (catalog as { domains: Array<{ groups?: Array<{ items?: Item[] }> }> }).domains
  .flatMap((domain) => domain.groups ?? []).flatMap((group) => group.items ?? []);
const moduleIds = new Set((registry as { modules: Array<{ id: string }> }).modules.map((m) => m.id));
const isOperationalModule = (id: string) => moduleIds.has(id);

describe("workspace view resolver", () => {
  it("routes every navigation catalog item to a registered view", () => {
    const unresolved = items
      .map((item) => ({ id: item.id, target: resolveNavigationTarget(item.id, { item, isOperationalModule }) }))
      .filter(({ target }) => target.kind === "tab" && !isRenderableTab(target.tab, isOperationalModule));
    expect(unresolved).toEqual([]);
  });

  it("honours an explicit catalog route over prefix rules", () => {
    const resolve = (id: string) => resolveWorkspaceTab(id, { item: items.find((i) => i.id === id), isOperationalModule });
    expect(resolve("platform_workflows")).toBe("onboarding");
    expect(resolve("workflow_inbox")).toBe("workflow_inbox");
    expect(resolve("platform_roles")).toBe("access_control");
    expect(resolve("platform_integrations")).toBe("integrations");
    expect(resolve("platform_security")).toBe("settings");
  });

  it("opens the platform console screens in the shell from the Platform console group", () => {
    const target = (id: string) => resolveNavigationTarget(id, { item: items.find((i) => i.id === id), isOperationalModule });
    expect(target("platform_companies")).toEqual({ kind: "tab", tab: "platform_companies" });
    expect(target("platform_company_users")).toEqual({ kind: "tab", tab: "platform_company_users" });
    expect(target("demo_data")).toEqual({ kind: "tab", tab: "demo_data" });
    expect(target("platform_master_data")).toEqual({ kind: "tab", tab: "platform_master_data" });
  });

  it("shows the Platform console group to platform operators only", () => {
    const group = (catalog as { domains: Array<{ id: string; groups: Array<{ heading: string; items: Item[] }> }> }).domains
      .find((d) => d.id === "platform")?.groups.find((g) => g.heading === "Platform console");
    expect(group?.items.map((i) => i.id)).toEqual(["platform_companies", "platform_company_users", "demo_data", "platform_master_data"]);
    const allow = () => true;
    for (const entry of group?.items ?? []) {
      const item = { id: entry.id, targetTab: entry.targetTab, platformAdminOnly: entry.platformAdminOnly };
      expect(canViewNavigationItem(item, allow, { role: "SUPER_ADMIN", platformAdmin: true })).toBe(true);
      expect(canViewNavigationItem(item, allow, { role: "SUPER_ADMIN", platformAdmin: false })).toBe(false);
      expect(canViewNavigationItem(item, allow, { role: "ADMIN" })).toBe(false);
    }
  });

  it("a view shared by several items opens each item's own sub-tab", () => {
    // Shared views and the source file whose SUB_FEATURE_TAB(S) map routes a sub id to its sub-tab.
    const VIEW_FILES: Record<string, string> = {
      people_core: "PeopleCoreView.js", attendance: "AttendanceView.tsx", leaves: "LeaveView.tsx", onboarding: "OnboardingView.tsx",
      team: "TeamView.tsx", contract_workforce: "ContractWorkforceView.tsx", helpdesk: "HelpdeskView.tsx", compliance: "ComplianceView.tsx",
      access_control: "AccessControlView.tsx", recruitment: "RecruitmentView.tsx", performance: "PerformanceView.tsx", learning: "LearningView.tsx",
      experience: "ExperienceView.tsx", payroll: "PayrollView.tsx", projects: "ProjectView.tsx", analytics: "AnalyticsView.tsx",
      integrations: "IntegrationsView.tsx", settings: "SettingsView.tsx", reports: "reports/ReportsView.tsx",
    };
    const routedIds = (file: string) => {
      const source = readFileSync(join(process.cwd(), "src/components/Workspace", file), "utf8");
      const keys = new Set<string>();
      for (const block of source.matchAll(/SUB_FEATURE_TABS?\s*:\s*Record<[^>]+>\s*=\s*\{([\s\S]*?)\};/g)) {
        for (const key of block[1].matchAll(/([a-z0-9_]+)\s*:/g)) keys.add(key[1]);
      }
      for (const literal of source.matchAll(/activeSubFeature\s*===\s*['"]([a-z0-9_]+)['"]/g)) keys.add(literal[1]);
      return keys;
    };
    const byTab = new Map<string, string[]>();
    for (const item of items) {
      const target = resolveNavigationTarget(item.id, { item, isOperationalModule });
      if (target.kind === "tab") byTab.set(target.tab, [...(byTab.get(target.tab) ?? []), item.id]);
    }
    const unrouted: string[] = [];
    for (const [tab, ids] of byTab) {
      if (ids.length < 2 || tab === "dashboard") continue; // dashboard items are consoles, selected by id
      const file = VIEW_FILES[tab];
      expect(file, `shared view ${tab} has no registered source`).toBeDefined();
      const routed = routedIds(file);
      for (const id of ids.slice(1)) if (!routed.has(id)) unrouted.push(`${tab}:${id}`);
    }
    expect(unrouted.sort()).toEqual([...PENDING_SUB_TAB_WIRING].sort());
  });
});

/**
 * Items that open a shared view whose sub-tab routing is not wired yet (they land on the view's default tab).
 * Reported to the owner; this list may only shrink. Adding an item here needs review.
 */
const PENDING_SUB_TAB_WIRING: string[] = [];
