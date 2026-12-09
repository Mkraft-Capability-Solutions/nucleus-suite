export declare const PLATFORM_OPERATOR_PERSONA: "PLATFORM_OPERATOR";
export declare const PLATFORM_TABS: string[];
export declare const PLATFORM_LANDING_TAB: string;
type Principal = { platformAdmin?: boolean; tenantId?: string | null } | null | undefined;
type Access = { platformAdmin?: boolean; tenant?: { id?: string | null } | null } | null | undefined;
export declare function isPlatformOperator(user: Principal, tenantAccess?: Access): boolean;
export declare function isTenantlessPlatformOperator(user: Principal, tenantAccess?: Access): boolean;
export declare function bypassesTenantPlan(tab: string | null | undefined, user: Principal, tenantAccess?: Access): boolean;
