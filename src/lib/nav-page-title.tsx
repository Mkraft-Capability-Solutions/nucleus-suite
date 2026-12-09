"use client";

import { createContext, useContext } from "react";

/**
 * The label of the side-menu item that opened the current screen (already translated), or null when the screen was
 * opened another way. Views use it as their page heading so the menu item, breadcrumb and heading always agree.
 */
export const NavPageTitleContext = createContext<string | null>(null);

export function usePageTitle(fallback: string): string {
  return useContext(NavPageTitleContext) ?? fallback;
}

/** Page heading text: the opening menu item's label, else the view's own title. */
export function NavPageTitle({ fallback }: { fallback: string }) {
  return <>{usePageTitle(fallback)}</>;
}
