/**
 * Responsive behaviour of the workspace navigation (left rail + sub-menu), shared by LeftDock, RightSubNav and the
 * mobile drawer so their breakpoints never drift apart.
 *
 * - docked  (>= 1024px): rail (labelled or icons, per viewer preference; icons only below 1280px) + docked sub-menu
 * - overlay (768-1023px): icon rail + sub-menu as a collapsible overlay panel that does not take layout space
 * - drawer  (< 768px):   rail and sub-menu are hidden and open together as an off-canvas drawer
 */
import { useSyncExternalStore } from 'react';

export type NavLayoutMode = 'docked' | 'overlay' | 'drawer';

export const NAV_DRAWER_QUERY = '(max-width: 767px)';
export const NAV_OVERLAY_QUERY = '(min-width: 768px) and (max-width: 1023px)';

/** Window event that opens/closes the drawer. `detail.open` forces a state; without it the drawer toggles. */
export const NAV_DRAWER_TOGGLE_EVENT = 'nucleus:toggle-nav-drawer';
/** Broadcast after every drawer state change (`detail.open`), so the header button can mirror aria-expanded. */
export const NAV_DRAWER_STATE_EVENT = 'nucleus:nav-drawer-state';
export const NAV_DRAWER_ID = 'workspace-nav-drawer';

export function requestNavDrawer(open?: boolean): void {
  window.dispatchEvent(new CustomEvent(NAV_DRAWER_TOGGLE_EVENT, { detail: open === undefined ? {} : { open } }));
}

function subscribe(onChange: () => void): () => void {
  const queries = [window.matchMedia(NAV_DRAWER_QUERY), window.matchMedia(NAV_OVERLAY_QUERY)];
  queries.forEach((query) => query.addEventListener('change', onChange));
  return () => queries.forEach((query) => query.removeEventListener('change', onChange));
}

function currentMode(): NavLayoutMode {
  if (window.matchMedia(NAV_DRAWER_QUERY).matches) return 'drawer';
  if (window.matchMedia(NAV_OVERLAY_QUERY).matches) return 'overlay';
  return 'docked';
}

export function useNavLayoutMode(): NavLayoutMode {
  return useSyncExternalStore(subscribe, currentMode, () => 'docked');
}

/**
 * Colour hue (1-8, CSS tokens --hue-N / --hue-N-wash defined in every theme) per navigation domain, so a module's
 * rail icon and all of its sub-menu icons share one recognisable accent.
 */
const DOMAIN_HUES: Readonly<Record<string, number>> = {
  dashboard: 1,
  core_hr: 2,
  people: 2,
  compliance: 2,
  helpdesk: 2,
  talent: 3,
  payroll_finance: 4,
  payroll: 4,
  workforce_ops: 5,
  analytics_ai: 6,
  analytics: 6,
  documents: 7,
  catalog: 7,
  platform: 8,
  settings: 8,
};

export function domainHue(domainId: string | null | undefined): number {
  return (domainId && DOMAIN_HUES[domainId]) || 1;
}
