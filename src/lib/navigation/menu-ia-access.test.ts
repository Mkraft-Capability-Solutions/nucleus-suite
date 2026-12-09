import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import catalog from "@/config/ui/navigation.catalog.json";
import registry from "@/config/ui/lib.operational-module-registry.json";
import { isRenderableTab, resolveNavigationTarget } from "@/lib/workspace-view-resolver";
import { MENU_IA } from "@/lib/navigation/menu-ia";
import { navigationModuleKey } from "@/lib/navigation-access";

type Item = { id: string; targetTab?: string; platformAdminOnly?: boolean };
const items = new Map<string, Item>();
for (const domain of catalog.domains as Array<{ id: string; groups: Array<{ items: Item[] }> }>) {
  for (const group of domain.groups) for (const item of group.items) items.set(`${domain.id}/${item.id}`, item);
}
const refs = (menuId: string) =>
  MENU_IA.filter((menu) => menu.id === menuId).flatMap((menu) => menu.categories.flatMap((c) => c.screens.flatMap((s) => s.items)));

describe("menu access by role", () => {
  it("platform_menu_items_are_platform_operator_only", () => {
    const open = refs("platform").filter((ref) => !items.get(`${ref.domain}/${ref.id}`)?.platformAdminOnly);
    expect(open).toEqual([]);
  });

  it("every_tenant_menu_item_is_gated_by_a_module_so_roles_decide_visibility", () => {
    const ungated = MENU_IA.filter((menu) => menu.id !== "platform")
      .flatMap((menu) => refs(menu.id))
      .filter((ref) => {
        const item = items.get(`${ref.domain}/${ref.id}`);
        return item && !/^s(10|[1-9])$/i.test(item.id) && !navigationModuleKey(item.id, item.targetTab);
      });
    expect(ungated).toEqual([]);
  });
});

describe("menu links resolve to real screens", () => {
  const modules = (registry as { modules: Array<{ id: string; formId?: string; screenId?: string }> }).modules;
  const normalise = (id: string) => id.toLowerCase().replace(/-/g, "_");
  const isOperationalModule = (id: string) =>
    modules.some((m) => [m.id, m.formId, m.screenId].some((candidate) => candidate && normalise(candidate) === normalise(id)));
  const everyRef = MENU_IA.flatMap((menu) => menu.categories.flatMap((c) => c.screens.flatMap((s) => s.items)));
  // Items a shared view answers with the "screen is being built" placeholder (SubScreenPending) have no page yet.
  const viewsDir = path.join(process.cwd(), "src/components/Workspace");
  const pendingIds = readdirSync(viewsDir)
    .filter((file) => /View\.tsx$/.test(file))
    .flatMap((file) =>
      readFileSync(path.join(viewsDir, file), "utf8")
        .split("\n")
        .filter((line) => line.includes("<SubScreenPending"))
        .flatMap((line) => [...line.matchAll(/activeSubFeature === "([a-z_]+)"/g)].map((m) => m[1])),
    );

  it("every_menu_item_exists_in_the_navigation_catalog", () => {
    expect(everyRef.filter((ref) => !items.has(`${ref.domain}/${ref.id}`)).map((ref) => `${ref.domain}/${ref.id}`)).toEqual([]);
  });

  it("every_menu_item_opens_a_renderable_page_or_route", () => {
    const broken = everyRef.filter((ref) => {
      if (/^s(10|[1-9])$/i.test(ref.id) || ["documents", "document_vault", "my_documents", "analytics_copilot"].includes(ref.id)) return false;
      const item = [...items.entries()].find(([key]) => key.endsWith(`/${ref.id}`))?.[1];
      const target = resolveNavigationTarget(ref.id, { item, isOperationalModule });
      return target.kind === "tab" && !isRenderableTab(target.tab, isOperationalModule);
    });
    expect(broken).toEqual([]);
  });

  it("no_menu_item_opens_the_screen_being_built_placeholder", () => {
    expect(everyRef.filter((ref) => pendingIds.includes(ref.id)).map((ref) => ref.id)).toEqual([]);
  });

  it("no_screen_lists_the_same_page_twice", () => {
    const seen = everyRef.map((ref) => `${ref.domain}/${ref.id}`);
    expect(seen.filter((key, index) => seen.indexOf(key) !== index)).toEqual([]);
  });
});
