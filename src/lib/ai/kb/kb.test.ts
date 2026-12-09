import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MENU_IA } from "@/lib/navigation/menu-ia";
import { buildKnowledgeBase, collectRouteFiles, exportedMethods, normaliseGroups, serialiseKnowledgeBase } from "@/lib/ai/kb/build";
import { NUCLEUS_KB, findScreen, holdsAnyGroup, screenAccess, searchKb, type KbScreen, type ScreenAccessContext } from "@/lib/ai/kb";

const root = process.cwd();
const routeFiles = collectRouteFiles(root);
const first = buildKnowledgeBase(routeFiles);

const ctx = (permissions: string[], overrides: Partial<ScreenAccessContext> = {}): ScreenAccessContext => ({
  permissions,
  roles: [],
  fullAccess: false,
  isEntitlementActive: () => true,
  ...overrides,
});

describe("knowledge base generation", () => {
  it("is_deterministic_for_the_same_catalogs", () => {
    const second = buildKnowledgeBase(collectRouteFiles(root));
    expect(serialiseKnowledgeBase(second)).toBe(serialiseKnowledgeBase(first));
    expect(second.contentHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("matches_the_committed_nucleus_kb_json (regenerate with npx tsx scripts/ai/build-kb.ts)", () => {
    const committed = readFileSync(path.join(root, "src/lib/ai/kb/nucleus_kb.json"), "utf8");
    expect(committed).toBe(serialiseKnowledgeBase(first));
  });

  it("contains_every_menu_ia_screen_with_a_route", () => {
    const refs = MENU_IA.flatMap((menu) => menu.categories.flatMap((c) => c.screens.flatMap((s) => s.items.map((ref) => `${ref.domain}/${ref.id}`))));
    const ids = new Set(first.screens.map((screen) => screen.id));
    expect(refs.filter((ref) => !ids.has(ref))).toEqual([]);
    expect(first.screens).toHaveLength(refs.length);
    for (const screen of first.screens) {
      expect(screen.route.kind === "route" ? screen.route.href : screen.route.tab, screen.id).toBeTruthy();
      expect(screen.titleKey).toMatch(/^navigation\.menu\.[a-z_]+\.screens\.[a-z_0-9]+\.label$/);
    }
  });

  it("indexes_every_exported_route_handler", () => {
    const expected = routeFiles.reduce((total, file) => total + exportedMethods(file.source).length, 0);
    const fromFiles = first.apis.filter((api) => routeFiles.some((file) => `/${file.file.replace(/^src\/app\//, "").replace(/\/route\.ts$/, "")}` === api.path));
    expect(fromFiles).toHaveLength(expected);
  });

  it("derives_screen_permissions_from_the_apis_behind_them", () => {
    expect(first.screens.find((s) => s.id === "core_hr/leave_requests")?.requiredPermissions).toEqual([["leave.read"]]);
    expect(first.actions.map((a) => a.id)).toEqual(expect.arrayContaining(["apply_leave", "raise_travel_request"]));
    expect(first.workflows.map((w) => w.id)).toContain("LEAVE_REQUEST");
  });

  it("normalises_permission_groups (an empty group means open)", () => {
    expect(normaliseGroups([["b", "a"], ["a", "b"], ["c"]])).toEqual([["a", "b"], ["c"]]);
    expect(normaliseGroups([["a"], []])).toEqual([]);
    expect(holdsAnyGroup([["a", "b"], ["c"]], ["c"])).toBe(true);
    expect(holdsAnyGroup([["a", "b"]], ["a"])).toBe(false);
  });

  it("reads_methods_from_every_export_style", () => {
    expect(exportedMethods("export async function GET() {}\nexport const POST = handler;\nexport { handler as PATCH };")).toEqual(["GET", "POST", "PATCH"]);
  });
});

describe("knowledge base search and access", () => {
  it("finds_screens_workflows_and_actions_by_keyword", () => {
    const kinds = new Set(searchKb("leave request", { limit: 25 }).map((hit) => hit.kind));
    expect(kinds).toContain("screen");
    expect(kinds).toContain("workflow");
    expect(kinds).toContain("action");
    expect(searchKb("", {})).toEqual([]);
  });

  it("resolves_a_screen_by_kb_id_or_navigation_id", () => {
    expect(findScreen("leave_requests")?.id).toBe("core_hr/leave_requests");
    expect(findScreen("core_hr/leave_requests")?.navId).toBe("leave_requests");
  });

  it("applies_plan_console_permission_and_platform_rules", () => {
    const leave = findScreen("leave_requests") as KbScreen;
    expect(screenAccess(leave, ctx(["leave.read"]))).toEqual({ allowed: true });
    expect(screenAccess(leave, ctx(["payroll.read"]))).toMatchObject({ allowed: false, reason: "missing_permission" });
    expect(screenAccess(leave, ctx(["leave.read"], { isEntitlementActive: () => false }))).toMatchObject({ allowed: false, reason: "not_entitled" });
    expect(screenAccess(leave, ctx([], { fullAccess: true }))).toEqual({ allowed: true });
    const platform = NUCLEUS_KB.screens.find((s) => s.platformOnly) as KbScreen;
    expect(screenAccess(platform, ctx([], { fullAccess: true }))).toMatchObject({ allowed: false, reason: "platform_only" });
  });
});
