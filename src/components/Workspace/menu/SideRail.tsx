"use client";

import { useState, type CSSProperties } from "react";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useT } from "@/hooks/useT";
import { MenuIcon } from "./MenuIcon";
import type { VisibleMenu } from "./useMenuModel";
import styles from "./Menu.module.css";

const COLLAPSE_KEY = "nucleus_left_rail";
/** Feature Catalog entry: its own brand icon (not used by any menu) and a hue token. */
const CATALOG_ICON = "layout-grid";
const CATALOG_HUE = 3;

/** The Feature Catalog toggle: a card grid of every screen the member may open (RBAC-filtered in CatalogGridView). */
export type SideRailCatalog = { readonly open: boolean; readonly onToggle: () => void };

/**
 * Left side bar: the main menus, with Admin and Platform pinned at the bottom (each shown only when the member may use
 * one of its screens), then the Feature Catalog entry. Collapses to an icon strip; the label then shows as a tooltip and stays the accessible name.
 */
export function SideRail({ menus, activeMenuId, onSelectMenu, catalog }: { menus: VisibleMenu[]; activeMenuId: string | null; onSelectMenu: (menu: VisibleMenu) => void; catalog?: SideRailCatalog }) {
  const { t } = useT();
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === "collapsed"; } catch { return false; }
  });
  const toggle = () => setCollapsed((previous) => {
    const next = !previous;
    try { localStorage.setItem(COLLAPSE_KEY, next ? "collapsed" : "expanded"); } catch { /* per-viewer preference only */ }
    return next;
  });
  const label = (menu: VisibleMenu) => t(`navigation.menu.${menu.id}.label`, menu.id);
  const item = (menu: VisibleMenu) => (
    <li key={menu.id}>
      <button
        type="button"
        className={styles.railItem}
        // The menu's hue from its data (runtime value): drives the selected wash and border.
        style={{ "--item-hue": `var(--hue-${menu.hue})` } as CSSProperties}
        aria-current={menu.id === activeMenuId && !catalog?.open ? "page" : undefined}
        title={collapsed ? label(menu) : undefined}
        aria-label={collapsed ? label(menu) : undefined}
        onClick={() => onSelectMenu(menu)}
      >
        <MenuIcon slug={menu.icon} hue={menu.hue} size="sm" />
        <span className={styles.railLabel}>{label(menu)}</span>
      </button>
    </li>
  );
  const main = menus.filter((menu) => menu.zone === "main");
  const bottom = menus.filter((menu) => menu.zone === "bottom");
  const catalogLabel = t("navigation.menu_feature_catalog", "Feature Catalog");
  // Shown to every member who has at least one menu: the catalog lists only the screens that member may open.
  const catalogItem = catalog && menus.length > 0 ? (
    <li key="feature-catalog">
      <button
        type="button"
        className={styles.railItem}
        style={{ "--item-hue": `var(--hue-${CATALOG_HUE})` } as CSSProperties}
        aria-current={catalog.open ? "page" : undefined}
        title={collapsed ? catalogLabel : undefined}
        aria-label={catalogLabel}
        data-feature-catalog="true"
        onClick={catalog.onToggle}
      >
        <MenuIcon slug={CATALOG_ICON} hue={CATALOG_HUE} size="sm" />
        <span className={styles.railLabel}>{catalogLabel}</span>
      </button>
    </li>
  ) : null;
  return (
    <nav className={styles.rail} data-collapsed={collapsed ? "true" : undefined} aria-label={t("navigation.menu_rail", "Main menu")}>
      <p className={styles.railCaption}>{t("navigation.menu_caption", "Menu")}</p>
      <ul className={`${styles.railList} ${styles.railMain}`}>{main.map(item)}</ul>
      {bottom.length > 0 || catalogItem ? <ul className={`${styles.railList} ${styles.railBottom}`}>{bottom.map(item)}{catalogItem}</ul> : null}
      <button
        type="button"
        className={styles.railCollapse}
        aria-pressed={collapsed}
        aria-label={collapsed ? t("navigation.menu_expand", "Expand menu") : t("navigation.menu_collapse", "Collapse menu")}
        title={collapsed ? t("navigation.menu_expand", "Expand menu") : t("navigation.menu_collapse", "Collapse menu")}
        onClick={toggle}
      >
        {collapsed ? <PanelLeftOpen size={18} aria-hidden="true" /> : <PanelLeftClose size={18} aria-hidden="true" />}
      </button>
    </nav>
  );
}
