/**
 * Pure helpers for the phone / tablet navigation (bottom bar + "More" sheet). Every destination is derived from the
 * navigation catalog (src/config/ui/navigation.catalog.json via getNavigationDomains); nothing here holds labels.
 */

export type MobileNavItem = { id: string; label: string; targetTab?: string; platformAdminOnly?: boolean; icon?: unknown; [key: string]: unknown };
export type MobileNavGroup = { heading?: string; items: MobileNavItem[] };
export type MobileNavDomain = { id: string; label: string; icon?: unknown; groups: MobileNavGroup[] };

/** The dashboard domain: the bottom bar's fixed first slot ("Home"). */
export const HOME_DOMAIN_ID = 'dashboard';

/** Bottom bar capacity: Home + module slots + assistant + More. */
export const BOTTOM_BAR_SLOTS = 5;

/**
 * Module domains a role reaches for most, in priority order. Ids are catalog domain ids; any id the person cannot
 * see is skipped and the remaining slots fill from the catalog order.
 */
export const ROLE_PRIMARY_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  SUPER_ADMIN: ['core_hr', 'payroll_finance', 'analytics_ai'],
  ADMIN: ['core_hr', 'platform', 'payroll_finance'],
  HR_MANAGER: ['core_hr', 'talent', 'payroll_finance'],
  FINANCE_MANAGER: ['payroll_finance', 'analytics_ai', 'core_hr'],
  PROJECT_MANAGER: ['workforce_ops', 'core_hr', 'analytics_ai'],
  MANAGER: ['workforce_ops', 'core_hr', 'talent'],
  TEAM_LEAD: ['workforce_ops', 'core_hr', 'talent'],
  EMPLOYEE: ['core_hr', 'documents', 'talent'],
};

/**
 * The module domains shown in the bottom bar for a role. `visibleIds` is the catalog order of domains the person may
 * open (RBAC-filtered by the caller); Home is excluded because it always holds the first slot.
 */
export function selectPrimaryDomains(role: string | null | undefined, visibleIds: readonly string[], hasAssistant: boolean): string[] {
  const capacity = BOTTOM_BAR_SLOTS - 2 - (hasAssistant ? 1 : 0);
  if (capacity <= 0) return [];
  const candidates = visibleIds.filter((id) => id !== HOME_DOMAIN_ID);
  const preferred = (role && ROLE_PRIMARY_DOMAINS[role.toUpperCase()]) || [];
  const ordered = [...preferred.filter((id) => candidates.includes(id)), ...candidates.filter((id) => !preferred.includes(id))];
  return ordered.slice(0, capacity);
}

/** The catalog domain that owns a workspace tab (by item target tab or item id), for the active state and title. */
export function domainForTab(domains: readonly MobileNavDomain[], activeTab: string | null | undefined, activeSubFeature?: string | null): MobileNavDomain | null {
  if (!activeTab) return null;
  if (activeTab === HOME_DOMAIN_ID) return domains.find((domain) => domain.id === HOME_DOMAIN_ID) ?? null;
  const items = (domain: MobileNavDomain) => domain.groups.flatMap((group) => group.items);
  if (activeSubFeature) {
    const bySub = domains.find((domain) => items(domain).some((item) => item.id === activeSubFeature && (item.targetTab ?? item.id) === activeTab));
    if (bySub) return bySub;
  }
  return domains.find((domain) => items(domain).some((item) => item.targetTab === activeTab || item.id === activeTab)) ?? null;
}

/** The menu item a tab belongs to (its title on the compact top bar). */
export function itemForTab(domains: readonly MobileNavDomain[], activeTab: string | null | undefined): MobileNavItem | null {
  if (!activeTab) return null;
  const all = domains.flatMap((domain) => domain.groups.flatMap((group) => group.items));
  return all.find((item) => item.id === activeTab) ?? all.find((item) => item.targetTab === activeTab) ?? null;
}

/** Case- and accent-insensitive menu search across domain names and their screens. */
export function filterDomains(domains: readonly MobileNavDomain[], query: string, label: (text: string) => string = (text) => text): MobileNavDomain[] {
  const normalise = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
  const needle = normalise(query.trim());
  if (!needle) return [...domains];
  return domains
    .map((domain) => {
      if (normalise(label(domain.label)).includes(needle)) return domain;
      const groups = domain.groups
        .map((group) => ({ ...group, items: group.items.filter((item) => normalise(label(item.label)).includes(needle)) }))
        .filter((group) => group.items.length > 0);
      return groups.length > 0 ? { ...domain, groups } : null;
    })
    .filter((domain): domain is MobileNavDomain => domain !== null);
}

/** Downward drag distance (px) on the sheet handle that dismisses the sheet. */
export const SHEET_DRAG_CLOSE_PX = 80;

/** Hue token (1-8, --hue-N) per header utility in the More sheet and bottom bar. */
export const UTILITY_HUES = { ask: 6, quick: 3, messages: 1, settings: 8, company: 2, language: 5, theme: 7, signOut: 4, more: 7 } as const;
