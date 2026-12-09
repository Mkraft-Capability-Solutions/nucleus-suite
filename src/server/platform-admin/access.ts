import "server-only";

import { cache } from "react";
import { auth } from "@/lib/auth";
import { databaseConfigured, sqlClient } from "@/lib/db";
import { type OperatorIdentity, operatorForSessionToken, readCookie } from "@/server/platform-control/break-glass";
import { principalMfaState } from "@/server/platform-control/principal-mfa";
import { BREAK_GLASS, capabilityScope, isScopedPrincipal, PLATFORM_MFA, PLATFORM_ROLE_CODES, type PlatformCapability, type PlatformPrincipalKind, type PlatformRoleCode } from "@/server/platform-control/policy";
import { HttpError } from "@/server/platform/http";

/**
 * Control-plane access (ADR NEW_0015, ADR NEW_0018). Three principals, all database-backed; no env allowlist:
 * - platform_admin: the break-glass supreme admin, via its own short session cookie (platform.operator_sessions);
 * - platform_owner / super_admin / saas_admin: an application user with that active grant (read through platform.active_role_of).
 * Platform owners and super admins also need a verified second factor bound to their session (D6).
 * Every /api/v1/platform/** route calls `requirePlatformAdmin`; tenant-specific routes pass `tenantId`, and a tenant
 * outside the principal's scope is 404 (never distinguishable from "does not exist").
 */

export type MfaState = "verified" | "setup_required" | "required";

export type PlatformAdmin = {
  kind: PlatformPrincipalKind;
  /** Application user id (owner / super admin); null for the break-glass account, which is not an application user. */
  userId: string | null;
  /** Break-glass operator id; null otherwise. */
  operatorId: string | null;
  /** Stable reference written to platform.audit_events.actor_ref and set as app.platform_actor_ref. */
  actorRef: string;
  email: string | null;
  name: string | null;
  /**
   * Raw session token that proves this principal to the database (app.platform_proof): the break-glass cookie, or the
   * verified second-factor cookie. Null until the second factor is verified (the database then sees no actor).
   */
  proof?: string | null;
  /** Setup CLIs only: names the 'script' actor; honoured by the database only on owner-role (non-app_runtime) sessions. */
  script?: string;
  /** Second-factor state; set by platformPrincipalFrom. CLI-built principals omit it (they never pass requirePlatformAdmin). */
  mfa?: MfaState;
};

export type SessionUser = { id: string; email: string; name: string; sessionId?: string };
export type RoleLookup = (userId: string) => Promise<PlatformRoleCode | null>;

const errorCode = (error: unknown) => (error as { code?: string })?.code ?? (error as { cause?: { code?: string } })?.cause?.code ?? "UNKNOWN";

/** Active platform role of this user. Fails closed (null) when the control plane is unreadable, without breaking sign-in. */
export const platformRoleOf: RoleLookup = async (userId) => {
  if (!databaseConfigured) return null;
  try {
    const rows = (await sqlClient`select role_code from platform.active_role_of(${userId})`) as Array<{ role_code: string }>;
    const code = rows[0]?.role_code;
    return PLATFORM_ROLE_CODES.find((role) => role === code) ?? null;
  } catch (error) {
    console.warn(JSON.stringify({ event: "platform_role_lookup_failed", code: errorCode(error) }));
    return null;
  }
};

/** Back-compat predicate: any platform role (owner or super admin). */
export const hasSuperAdminGrant = async (userId: string) => (await platformRoleOf(userId)) !== null;

const cachedRole = cache((userId: string) => platformRoleOf(userId));
const cachedOperator = cache((token: string) => operatorForSessionToken(token));

export async function decideSuperAdmin(user: { id: string } | null | undefined, lookup: RoleLookup): Promise<boolean> {
  return user?.id ? (await lookup(user.id)) !== null : false;
}

/**
 * True when this application user may open the platform console (platform owner or super admin). Drives
 * `tenantAccess.platformAdmin`. Cached per server render; never cached with the session, so a revoke applies next request.
 */
export async function isPlatformAdmin(user: { id: string } | null | undefined): Promise<boolean> {
  return decideSuperAdmin(user, cachedRole);
}

export type PrincipalDeps = {
  operatorForToken: (token: string) => Promise<OperatorIdentity | null>;
  sessionUser: (headers: Headers) => Promise<SessionUser | null>;
  platformRole: RoleLookup;
  mfaState: (userId: string, sessionId: string | undefined, headers: Headers) => Promise<MfaState>;
  tenantInScope: (principal: PlatformAdmin, tenantId: string) => Promise<boolean>;
};

/** SQL scope check: platform.tenant_in_scope derives the actor from the session proof (migration 0057). */
export async function tenantInScopeSql(principal: PlatformAdmin, tenantId: string): Promise<boolean> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) return false;
  const results = (await sqlClient.transaction([
    sqlClient`select set_config('app.platform_proof', ${principal.proof ?? ""}, true)`,
    sqlClient`select platform.tenant_in_scope(${tenantId}::uuid) as ok`,
  ])) as [unknown, Array<{ ok: boolean }>];
  return results[1][0]?.ok === true;
}

const defaultDeps: PrincipalDeps = {
  operatorForToken: (token) => cachedOperator(token),
  sessionUser: async (headers) => {
    const session = await auth.api.getSession({ headers }).catch(() => null);
    return session?.user ? { id: session.user.id, email: session.user.email, name: session.user.name, sessionId: session.session?.id } : null;
  },
  platformRole: (userId) => cachedRole(userId),
  mfaState: (userId, sessionId, headers) => principalMfaState(userId, sessionId, readCookie(headers.get("cookie"), PLATFORM_MFA.cookieName)),
  tenantInScope: tenantInScopeSql,
};

/** The control-plane principal for these request headers, or null. The break-glass session wins when both exist. */
export async function platformPrincipalFrom(headers: Headers, deps: PrincipalDeps = defaultDeps): Promise<PlatformAdmin | null> {
  if (!databaseConfigured) return null;
  const token = readCookie(headers.get("cookie"), BREAK_GLASS.cookieName);
  const operator = token ? await deps.operatorForToken(token) : null;
  if (operator && token) return { kind: operator.role, userId: null, operatorId: operator.id, actorRef: operator.id, email: null, name: null, mfa: "verified", proof: token };
  const user = await deps.sessionUser(headers);
  const role = user ? await deps.platformRole(user.id) : null;
  if (user && role) {
    const mfa = await deps.mfaState(user.id, user.sessionId, headers);
    const proof = mfa === "verified" ? readCookie(headers.get("cookie"), PLATFORM_MFA.cookieName) : null;
    return { kind: role, userId: user.id, operatorId: null, actorRef: user.id, email: user.email, name: user.name, mfa, proof };
  }
  return null;
}

const requestMemo = new WeakMap<Request, Promise<PlatformAdmin | null>>();

export type RequireOptions = {
  /** Tenant the action targets: required in scope for `own` capabilities, else 404. */
  tenantId?: string;
  /** Only the second-factor enrolment routes accept a principal whose factor is not yet verified. */
  allowPendingMfa?: boolean;
  deps?: PrincipalDeps;
};

/** Enforced on every /api/v1/platform/** route: 401 without any session, 403 without the capability or second factor, 404 out of scope. */
export async function requirePlatformAdmin(request: Request, capability: PlatformCapability = "tenants.read", options: RequireOptions = {}): Promise<PlatformAdmin> {
  const deps = options.deps ?? defaultDeps;
  if (!databaseConfigured) {
    throw new HttpError({ status: 503, code: "SERVICE_UNAVAILABLE", message: "Identity storage is not configured." });
  }
  let pending = options.deps ? undefined : requestMemo.get(request);
  if (!pending) {
    pending = platformPrincipalFrom(request.headers, deps);
    if (!options.deps) requestMemo.set(request, pending);
  }
  const principal = await pending;
  if (!principal) {
    const signedIn = Boolean(readCookie(request.headers.get("cookie"), BREAK_GLASS.cookieName)) || Boolean(await deps.sessionUser(request.headers));
    throw signedIn
      ? new HttpError({ status: 403, code: "FORBIDDEN", message: "Platform administrator access is required." })
      : new HttpError({ status: 401, code: "UNAUTHORIZED", message: "Authentication required." });
  }
  if ((principal.mfa ?? "required") !== "verified" && !options.allowPendingMfa) {
    throw new HttpError({ status: 403, code: principal.mfa === "setup_required" ? "MFA_SETUP_REQUIRED" : "MFA_REQUIRED", message: "Verify your authenticator code to use the platform console." });
  }
  const scope = capabilityScope(principal.kind, capability);
  if (!scope) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This platform action is not available to your role." });
  }
  if (options.tenantId && scope === "own" && !(await deps.tenantInScope(principal, options.tenantId))) {
    throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  }
  return principal;
}

/** Slugs of the tenants in this principal's scope, or null when the scope is every tenant. */
export async function scopedTenantSlugs(principal: PlatformAdmin): Promise<Set<string> | null> {
  if (!isScopedPrincipal(principal.kind)) return null;
  const results = (await sqlClient.transaction([
    sqlClient`select set_config('app.platform_admin', 'true', true)`,
    sqlClient`select set_config('app.platform_proof', ${principal.proof ?? ""}, true)`,
    sqlClient`select slug from tenants where platform.tenant_in_scope(id) limit 1000`,
  ])) as [unknown, unknown, Array<{ slug: string }>];
  return new Set(results[2].map((row) => row.slug));
}

type SlugBody = { tenantSlug?: unknown; scope?: { kind?: unknown; tenantSlug?: unknown } };

/**
 * For routes whose target tenant is named by slug in the JSON body (demo data, master data): the capability check
 * plus the scope check. Reads a clone, so the handler can still read the body. "All tenants" needs scope `all`.
 */
export async function requirePlatformAdminForBody(request: Request, capability: PlatformCapability, options: RequireOptions = {}): Promise<PlatformAdmin> {
  const principal = await requirePlatformAdmin(request, capability, options);
  if (capabilityScope(principal.kind, capability) === "all") return principal;
  const body = (await request.clone().json().catch(() => null)) as SlugBody | null;
  const slug = typeof body?.tenantSlug === "string" ? body.tenantSlug : typeof body?.scope?.tenantSlug === "string" ? body.scope.tenantSlug : null;
  if (body?.scope?.kind === "all") throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This platform action is not available to your role." });
  const slugs = await scopedTenantSlugs(principal);
  if (slug && slugs && !slugs.has(slug.trim().toLowerCase())) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  return principal;
}
