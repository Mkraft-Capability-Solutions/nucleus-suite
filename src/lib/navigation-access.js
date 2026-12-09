
import { readData } from '../services/workspace-data.mjs';
import { isPlatformOperator, isTenantlessPlatformOperator } from './platform-operator';
import { getOperationalModule } from './operational-module-registry';

const getItemModuleKeys = () => readData("lib.navigation-access", "itemModuleKeys_1");
const getDomainModuleKeys = () => readData("lib.navigation-access", "domainModuleKeys_2");

export function navigationModuleKey(itemId, targetTab) {
    const operational = getOperationalModule(itemId);
    return operational?.primary || getItemModuleKeys()[itemId] || getItemModuleKeys()[targetTab] || targetTab || null;
}

/**
 * `isNavItemEnabled` (from useAuth) hides items whose module, sub-module or feature is not part of
 * the organisation's plan; the role check below then decides within what the plan allows.
 */
/** @param {{ id: string, targetTab?: string, platformAdminOnly?: boolean }} item */
export function canViewNavigationItem({ id, targetTab, platformAdminOnly }, isModuleAllowed, user, isNavItemEnabled = () => true) {
    // Platform-operator tools (e.g. demo data) are hidden from tenant roles; the API enforces access.
    if (platformAdminOnly) return isPlatformOperator(user);
    // No company yet: tenant modules are not offered, only the platform console.
    if (isTenantlessPlatformOperator(user)) return false;
    if (!isNavItemEnabled(id)) return false;
    if (/^s(10|[1-9])$/i.test(id || '')) return true;
    const moduleKey = navigationModuleKey(id, targetTab);
    return !moduleKey || isModuleAllowed(moduleKey, user?.role, user?.id || user?.email);
}

export function canViewNavigationDomain(domainId, isModuleAllowed, user) {
    // Every signed-in role has at least its self-service console; console-level rules
    // determine which dashboard options appear inside this domain.
    if (isTenantlessPlatformOperator(user)) return domainId === 'platform';
    if (domainId === 'dashboard') return true;
    const keys = getDomainModuleKeys()[domainId] || [];
    return keys.length === 0 || keys.some((moduleKey) => isModuleAllowed(moduleKey, user?.role, user?.id || user?.email));
}
