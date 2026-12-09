"use client";

import { useMemo } from "react";
import { useAuth } from "@/context/AuthContext";
import { canViewNavigationItem } from "@/lib/navigation-access";
import { isPlatformOperator } from "@/lib/platform-operator";
import { MENU_IA, type MenuItemRef } from "@/lib/navigation/menu-ia";
import { BRAND_ICON_SLUGS } from "@/lib/navigation/brand-icon-slugs";
import { getNavigationDomains } from "@/lib/workspace-navigation";

/** A live screen the signed-in member may open, with its catalog label (shown for merged screens). */
export type VisibleItem = MenuItemRef & { label: string; icon: string };
export type VisibleScreen = { id: string; icon: string; items: VisibleItem[] };
export type VisibleCategory = { id: string; icon: string; screens: VisibleScreen[] };
export type VisibleMenu = { id: string; hue: number; icon: string; zone: "main" | "bottom"; categories: VisibleCategory[] };

type CatalogItem = { id: string; label: string; targetTab?: string; platformAdminOnly?: boolean };
type CatalogDomain = { id: string; groups: Array<{ items: CatalogItem[] }> };

const CONSOLE_ID = /^s(10|[1-9])$/i;

/**
 * The menu the member may use: MENU_IA filtered by the same rules as the previous navigation (module entitlement,
 * tenant feature switches, permitted dashboards). A screen shows when one of its live screens is visible; a category
 * or menu with nothing visible is hidden. UI only: every API still authorizes on the server.
 */
export function useMenuModel(): VisibleMenu[] {
  const { user, isModuleAllowed, isNavItemEnabled, isConsoleAllowed } = useAuth();
  return useMemo(() => {
    const catalog = new Map<string, CatalogItem>();
    for (const domain of getNavigationDomains() as CatalogDomain[]) {
      for (const group of domain.groups) for (const item of group.items) catalog.set(`${domain.id}/${item.id}`, item);
    }
    // A screen merged into another keeps its own icon when one exists for its id, else the icon of the screen it sits in.
    const visible = (ref: MenuItemRef, fallbackIcon: string): VisibleItem | null => {
      const item = catalog.get(`${ref.domain}/${ref.id}`);
      if (!item) return null;
      const allowed = CONSOLE_ID.test(item.id)
        ? isConsoleAllowed(item.id.toUpperCase(), user?.role)
        : canViewNavigationItem(item, isModuleAllowed, user, isNavItemEnabled);
      const own = ref.id.replace(/_/g, "-");
      return allowed ? { ...ref, label: item.label, icon: BRAND_ICON_SLUGS.has(own) ? own : fallbackIcon } : null;
    };
    // The Platform menu is for platform operators only, whatever its items say (defence in depth; APIs re-check).
    const platform = isPlatformOperator(user);
    return MENU_IA.filter((menu) => menu.id !== "platform" || platform).map((menu) => ({
      id: menu.id,
      hue: menu.hue,
      icon: menu.icon,
      zone: menu.zone,
      categories: menu.categories
        .map((category) => {
          const screens = category.screens
            .map((screen) => ({ id: screen.id, icon: screen.icon, items: screen.items.map((ref) => visible(ref, screen.icon)).filter((item): item is VisibleItem => item !== null) }))
            .filter((screen) => screen.items.length > 0);
          // A tab shows the icon of its first screen.
          return { id: category.id, icon: screens[0]?.icon ?? menu.icon, screens };
        })
        .filter((category) => category.screens.length > 0),
    })).filter((menu) => menu.categories.length > 0);
  }, [user, isModuleAllowed, isNavItemEnabled, isConsoleAllowed]);
}

/** The menu, category and screen holding the open live screen, if any. */
export function locateScreen(menus: VisibleMenu[], domain: string | null, itemId: string | null) {
  for (const menu of menus) {
    for (const category of menu.categories) {
      for (const screen of category.screens) {
        if (screen.items.some((item) => item.id === itemId && (!domain || item.domain === domain))) return { menu, category, screen };
      }
    }
  }
  for (const menu of menus) {
    for (const category of menu.categories) {
      for (const screen of category.screens) if (screen.items.some((item) => item.id === itemId)) return { menu, category, screen };
    }
  }
  return null;
}
