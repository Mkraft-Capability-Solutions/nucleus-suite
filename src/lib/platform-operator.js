/**
 * One predicate for "this person operates the platform", shared by the navigation and the workspace
 * content gates so the menu and the screen can never disagree. The server stays authoritative:
 * every /api/v1/platform/** route enforces `requirePlatformAdmin` regardless of this client state.
 */
export const PLATFORM_OPERATOR_PERSONA = 'PLATFORM_OPERATOR';

/** Platform tabs a tenant-less operator lands on and may use. */
export const PLATFORM_TABS = ['platform_companies', 'platform_company_users', 'platform_master_data', 'demo_data'];

export const PLATFORM_LANDING_TAB = 'platform_companies';

/** The server-resolved access (`tenantAccess`) wins; the signed-in profile is the fallback while it loads. */
export function isPlatformOperator(user, tenantAccess) {
    if (tenantAccess && typeof tenantAccess.platformAdmin === 'boolean') return tenantAccess.platformAdmin;
    return Boolean(user?.platformAdmin);
}

/** A platform operator who has no active company: only platform tools apply. */
export function isTenantlessPlatformOperator(user, tenantAccess) {
    if (!isPlatformOperator(user, tenantAccess)) return false;
    const tenantId = tenantAccess ? tenantAccess.tenant?.id : user?.tenantId;
    return !tenantId;
}

/** Platform tabs are gated by the platform role alone, never by a company's plan; everyone else keeps the plan gate. */
export function bypassesTenantPlan(tab, user, tenantAccess) {
    return PLATFORM_TABS.includes(tab) && isPlatformOperator(user, tenantAccess);
}
