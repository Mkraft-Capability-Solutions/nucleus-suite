/**
 * Control-plane principals and what each may do (ADR NEW_0015, ADR NEW_0018 accepted).
 * - platform_admin: L0, the single break-glass supreme admin (platform.operators). Unrestricted, incl. database
 *                   backup and restore. Never shown to anyone else.
 * - platform_owner: L1, an application user with the `platform_owner` grant. Everything on every tenant, except
 *                   creating platform owners (D2) and the database itself.
 * - super_admin:    L2, an application user with the `super_admin` grant. Operates only the tenants it owns.
 * - saas_admin:     L3, an application user with the `saas_admin` grant, optionally scoped to one company
 *                   (platform.role_grants.scope_tenant_id; NULL = every company). Runs companies inside its scope:
 *                   company settings, subscriptions/entitlements, company users, demo data and master data. It cannot
 *                   create, archive or purge companies, grant any platform role, use break-glass or touch the database.
 * No tenant role, however privileged, maps to any of them. This table is also the fixture of policy.test.ts.
 */

export const PLATFORM_ROLE = { platformOwner: "platform_owner", superAdmin: "super_admin", saasAdmin: "saas_admin" } as const;
export type PlatformRoleCode = (typeof PLATFORM_ROLE)[keyof typeof PLATFORM_ROLE];
export const PLATFORM_ROLE_CODES: readonly PlatformRoleCode[] = Object.values(PLATFORM_ROLE);

export const PLATFORM_CAPABILITIES = [
  "platform.config",
  "tenants.read",
  "tenants.create",
  "tenants.manage",
  "tenants.archive",
  "tenants.assign_owner",
  "data.purge",
  "demo_data.run",
  "master_data.run",
  "owners.manage",
  "super_admins.read",
  "super_admins.manage",
  "saas_admins.read",
  "saas_admins.manage",
  "tenant_admins.manage",
  "tenant_users.manage",
  "audit.read",
  "database.backup",
  "database.restore",
] as const;
export type PlatformCapability = (typeof PLATFORM_CAPABILITIES)[number];

export type PlatformPrincipalKind = "platform_admin" | PlatformRoleCode;

/** `all`: every tenant; `own`: only tenants the principal owns (checked against platform.tenant_in_scope). */
export type CapabilityScope = "all" | "own";

/** Numeric level: a principal may grant only roles with a strictly higher number (ADR NEW_0018 §5). */
export const PLATFORM_LEVEL: Readonly<Record<PlatformPrincipalKind, number>> = { platform_admin: 0, platform_owner: 10, super_admin: 20, saas_admin: 30 };

const SUPREME_ONLY: ReadonlySet<PlatformCapability> = new Set(["owners.manage", "database.backup", "database.restore"]);
const SUPER_ADMIN_OWN: ReadonlySet<PlatformCapability> = new Set([
  "tenants.read", "tenants.manage", "tenants.archive", "data.purge", "demo_data.run", "master_data.run",
  "super_admins.read", "saas_admins.read", "saas_admins.manage", "tenant_admins.manage", "tenant_users.manage", "audit.read",
]);
/** L3: inside its company scope only; never company lifecycle (create/archive/purge), platform roles or the database. */
const SAAS_ADMIN_OWN: ReadonlySet<PlatformCapability> = new Set([
  "tenants.read", "tenants.manage", "demo_data.run", "master_data.run", "tenant_users.manage", "audit.read",
]);

export const PLATFORM_MATRIX: Readonly<Record<PlatformPrincipalKind, Readonly<Partial<Record<PlatformCapability, CapabilityScope>>>>> = {
  platform_admin: Object.fromEntries(PLATFORM_CAPABILITIES.map((capability) => [capability, "all"])),
  platform_owner: Object.fromEntries(PLATFORM_CAPABILITIES.filter((capability) => !SUPREME_ONLY.has(capability)).map((capability) => [capability, "all"])),
  super_admin: { ...Object.fromEntries([...SUPER_ADMIN_OWN].map((capability) => [capability, "own"])), "tenants.create": "all" },
  saas_admin: Object.fromEntries([...SAAS_ADMIN_OWN].map((capability) => [capability, "own"])),
};

export const capabilityScope = (kind: PlatformPrincipalKind, capability: PlatformCapability): CapabilityScope | null => PLATFORM_MATRIX[kind][capability] ?? null;

export const canDo = (kind: PlatformPrincipalKind, capability: PlatformCapability) => capabilityScope(kind, capability) !== null;

/** The capability that grants and revokes this platform role. */
export const MANAGE_CAPABILITY: Readonly<Record<PlatformRoleCode, PlatformCapability>> = {
  platform_owner: "owners.manage",
  super_admin: "super_admins.manage",
  saas_admin: "saas_admins.manage",
};

/** Platform roles this principal may grant or revoke: strictly below its own level, and only with the managing capability. */
export const grantableRoles = (kind: PlatformPrincipalKind): PlatformRoleCode[] =>
  PLATFORM_ROLE_CODES.filter((role) => PLATFORM_LEVEL[role] > PLATFORM_LEVEL[kind] && canDo(kind, MANAGE_CAPABILITY[role]));

/**
 * Password resets follow the ladder (owner directive 2026-12-08): a principal resets only strictly lower platform levels;
 * company users (no platform role, `null`) are reset by any principal holding `tenant_users.manage` in scope.
 */
export const canResetPasswordOf = (actor: PlatformPrincipalKind, target: PlatformRoleCode | null): boolean =>
  target === null ? canDo(actor, "tenant_users.manage") : PLATFORM_LEVEL[target] > PLATFORM_LEVEL[actor];

/** Principals whose `own` scope must be read from SQL (platform.tenant_in_scope); the others see every company. */
export const isScopedPrincipal = (kind: PlatformPrincipalKind) => kind === "super_admin" || kind === "saas_admin";

/**
 * A SaaS admin's company scope. The supreme admin and the platform owner may leave it empty (every company); a super
 * admin must name a company it owns (re-checked in platform.grant_role_scoped).
 */
export function saasAdminScopeProblem(kind: PlatformPrincipalKind, scopeTenantId: string | null): "scope_required" | null {
  return kind === "super_admin" && !scopeTenantId ? "scope_required" : null;
}

/**
 * Platform audit ladder (migration 0072, platform.v_audit_events is authoritative): a level sees its own rows and the
 * rows of the levels below it, never a level above. `sameActor` = the row was written by the viewer itself.
 * Company scoping of super-admin and SaaS-admin rows is applied in SQL only.
 */
export function platformAuditVisibleTo(viewer: PlatformPrincipalKind, actor: PlatformPrincipalKind | "script", sameActor: boolean): boolean {
  switch (viewer) {
    case "platform_admin":
      return true;
    case "platform_owner":
      return actor !== "platform_admin";
    case "super_admin":
      return (actor === "super_admin" && sameActor) || actor === "saas_admin";
    case "saas_admin":
      return actor === "saas_admin" && sameActor;
    default: {
      const unreachable: never = viewer;
      return unreachable;
    }
  }
}

/** Hard purge needs the company archived first for everyone except the supreme admin (D4). */
export function purgeBlockedReason(kind: PlatformPrincipalKind, tenantStatus: string | null): "not_archived" | null {
  if (kind === "platform_admin") return null;
  return tenantStatus === "archived" ? null : "not_archived";
}

/** Second factor for platform owners, super admins and SaaS admins (D6): a verified TOTP bound to one application session. */
export const PLATFORM_MFA = {
  cookieName: "__Host-nucleus_platform_mfa",
  sessionHours: 12,
  issuer: "Nucleus Platform",
} as const;

/** Break-glass session and login throttling. */
export const BREAK_GLASS = {
  /** `__Host-`: Secure, host-only, path `/` (browsers treat http://localhost as secure for this). */
  cookieName: "__Host-nucleus_platform_session",
  sessionMinutes: 15,
  attemptWindowMinutes: 15,
  maxFailuresPerAccount: 5,
  maxFailuresPerClient: 20,
  tokenBytes: 32,
  issuer: "Nucleus Platform",
} as const;

/**
 * The principal a setup CLI acts as (owner-role connection only; the database ignores it on app_runtime sessions and
 * then sees no actor). Every scoped read is "all" and audit rows are written with actor kind `script`.
 */
export function scriptPrincipal(name: string, user: { id: string; email: string | null; name: string | null } | null = null) {
  return {
    kind: PLATFORM_ROLE.platformOwner as PlatformPrincipalKind,
    userId: user?.id ?? null,
    operatorId: null,
    actorRef: `script:${name}`,
    email: user?.email ?? null,
    name: user?.name ?? null,
    proof: null,
    script: name,
    mfa: "verified" as const,
  };
}
