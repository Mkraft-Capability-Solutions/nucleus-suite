import "server-only";

import { cookies } from "next/headers";
import { databaseConfigured, sqlClient } from "@/lib/db";
import { authorize, type AuthorizationContext } from "@/server/identity/authorization";
import { IdentityError, resolveAuthorizationContext } from "@/server/identity/tenant-context";
import { HttpError } from "@/server/platform/http";
import { entitlementForApiPath } from "@/lib/entitlements/routes";
import type { ResolvedEntitlements } from "@/lib/entitlements/types";
import { requireEntitlement } from "@/server/entitlements/service";

export { ACTIVE_TENANT_COOKIE } from "@/server/identity/active-tenant";
import { ACTIVE_TENANT_COOKIE } from "@/server/identity/active-tenant";

export type Access = {
  context: AuthorizationContext;
  tenantId: string;
  /** Loaded once per request by requireAccess; see src/server/entitlements/service.ts. */
  entitlements?: ResolvedEntitlements;
};

/**
 * Outcome of resolving the caller's tenant access without throwing, for the shell and bootstrap routes:
 * - `tenant`: an active member of the selected (or only) organisation;
 * - `no_membership`: signed in, but a member of no active organisation. `platformOperator` is not decided here; the
 *   caller checks it with `isPlatformAdmin` (src/server/platform-admin/access.ts) and opens the platform console per
 *   src/lib/platform-operator.js;
 * - `selection_required`: a member of several organisations with no valid selection (the shell shows the switcher);
 * - `unauthenticated` / `unavailable`: no session, or identity storage is down.
 */
export type AccessResolution =
  | { kind: "tenant"; access: Access }
  | { kind: "no_membership" }
  | { kind: "selection_required" }
  | { kind: "unauthenticated" }
  | { kind: "unavailable" };

/** Stable API error codes for each refusal (clients branch on `code`, never on `message`). */
export const ACCESS_ERROR_CODE = {
  unauthenticated: "UNAUTHORIZED",
  no_membership: "NO_TENANT",
  not_a_member: "FORBIDDEN",
  tenant_selection_required: "TENANT_SELECTION_REQUIRED",
  unavailable: "SERVICE_UNAVAILABLE",
} as const;

/** The tenant the user selected: explicit argument, else the server-set httpOnly active-tenant cookie. */
async function selectedTenant(tenantId?: string): Promise<string | null> {
  if (tenantId) return tenantId;
  return (await cookies()).get(ACTIVE_TENANT_COOKIE)?.value ?? null;
}

/**
 * Resolve the caller's tenant access as a typed result; never throws for identity outcomes (only for unexpected
 * failures). Tenant comes only from the session's memberships: the selection (argument or active-tenant cookie) is
 * honoured when the user is a member of it; request headers are never trusted for tenant choice.
 */
export async function resolveAccess(request: Request, tenantId?: string): Promise<AccessResolution> {
  if (!databaseConfigured) return { kind: "unavailable" };
  try {
    const context = await resolveAuthorizationContext(request.headers, await selectedTenant(tenantId));
    return { kind: "tenant", access: { context, tenantId: context.tenantId } };
  } catch (error) {
    if (!(error instanceof IdentityError)) throw error;
    switch (error.reason) {
      case "unauthenticated": return { kind: "unauthenticated" };
      case "unavailable": return { kind: "unavailable" };
      case "tenant_selection_required": return { kind: "selection_required" };
      case "no_membership":
      case "not_a_member": return { kind: "no_membership" };
      default: {
        const unreachable: never = error.reason;
        throw new Error(`Unhandled identity reason ${String(unreachable)}`);
      }
    }
  }
}

/**
 * Resolve the caller's tenant and authorization context, then check that the requested API is part of that tenant's
 * plan (module → sub-module → feature). Refusals are typed HttpErrors (401 UNAUTHORIZED, 403 NO_TENANT, 403 FORBIDDEN,
 * 409 TENANT_SELECTION_REQUIRED, 503 SERVICE_UNAVAILABLE), never a 500. See `resolveAccess` for tenant selection.
 */
export async function requireAccess(request: Request, tenantId?: string): Promise<Access> {
  if (!databaseConfigured) {
    throw new HttpError({ status: 503, code: ACCESS_ERROR_CODE.unavailable, message: "Identity storage is not configured." });
  }
  try {
    const context = await resolveAuthorizationContext(request.headers, await selectedTenant(tenantId));
    const access: Access = { context, tenantId: context.tenantId };
    await enforceApiEntitlement(access, request);
    return access;
  } catch (error) {
    if (error instanceof IdentityError) {
      throw new HttpError({ status: error.status, code: ACCESS_ERROR_CODE[error.reason], message: error.message, retryable: error.status === 503 });
    }
    throw error;
  }
}

/** 403 FEATURE_DISABLED when the request path belongs to a module, sub-module or feature that is off. */
async function enforceApiEntitlement(access: Access, request: Request) {
  let pathname: string;
  try {
    pathname = new URL(request.url).pathname;
  } catch {
    return;
  }
  const guard = entitlementForApiPath(pathname);
  if (guard.kind === "entitlement") await requireEntitlement(access, guard.key);
}

/** Enforce a permission check; never leak resource existence on denial. */
export function enforce(
  context: AuthorizationContext,
  action: string,
  resource: { tenantId: string; sensitivity?: readonly string[] },
  requestedFields?: readonly string[],
): void {
  const decision = authorize(context, { action, resource, requestedFields });
  if (!decision.allowed) {
    if (decision.reasonCode === "TENANT_CONTEXT_MISMATCH") {
      throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
    }
    if (decision.reasonCode === "FIELD_FORBIDDEN") {
      throw new HttpError({ status: 403, code: "FORBIDDEN", message: "The current role cannot access one or more requested fields." });
    }
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This action is not permitted for the current role." });
  }
}

/** GUC prelude every tenant-scoped transaction must run first (pooled-safe). */
export function tenantPrelude(access: Access) {
  return [
    // One statement (the prelude length is fixed): app.viewed_by feeds audit_events.viewed_by_user_id (migration 0078).
    sqlClient`select set_config('app.user_id', ${access.context.actorUserId}, true), set_config('app.viewed_by', ${access.context.viewedBy ?? ""}, true)`,
    sqlClient`select set_config('app.tenant_id', ${access.tenantId}, true)`,
    sqlClient`select set_config('app.membership_id', ${access.context.membershipId}, true)`,
  ];
}

export const TENANT_PRELUDE_LENGTH = 3;
/** Null out non-UUID request ids so `::uuid` casts never fail. */
export function uuidOrNull(value: string | null | undefined): string | null {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return value && uuidPattern.test(value) ? value : null;
}

/** Drop the prelude outputs so statement results align 1:1 with inputs. */
export function stripPrelude<T>(results: T[]): T[] {
  return results.slice(TENANT_PRELUDE_LENGTH);
}

/**
 * Run tenant-scoped statements in one pooled-safe transaction and return
 * ONLY the statement results (prelude outputs stripped). Always use this
 * instead of manual sqlClient.transaction + destructuring.
 */
export async function tenantTx(access: Access, statements: any[]): Promise<unknown[]> {
  // Statements built with `sqlClient.query(text, values)` carry numbered placeholders that may repeat
  // ($2 used twice). Re-issue them through the same driver's `query` so values bind by number.
  const normalised = statements.map((stmt) =>
    stmt && typeof stmt.text === "string" && Array.isArray(stmt.values) && typeof sqlClient.query === "function"
      ? sqlClient.query(stmt.text, stmt.values)
      : stmt,
  );
  const results = (await sqlClient.transaction([...tenantPrelude(access), ...normalised])) as unknown[];
  return stripPrelude(results);
}

export type AuditEntry = {
  action: string;
  entityType: string;
  entityId: string;
  reason?: string;
  after?: unknown;
  requestId?: string;
};

export async function recordAudit(access: Access, entry: AuditEntry): Promise<void> {
  const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const requestId = entry.requestId && uuidPattern.test(entry.requestId) ? entry.requestId : null;
  await tenantTx(access, [
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (
        ${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId},
        ${entry.action}, ${entry.entityType}, ${entry.entityId},
        ${entry.reason ?? null}, ${entry.after === undefined ? null : JSON.stringify(entry.after)}::jsonb,
        ${requestId}::uuid
      )
    `,
  ]);
}

export type OutboxEvent = {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: unknown;
  idempotencyKey?: string;
};

export type IdempotencyOutcome = "accept" | "replay" | "conflict";

export async function checkIdempotency(
  access: Access,
  operation: string,
  key: string,
  fingerprint: string,
): Promise<{ outcome: IdempotencyOutcome; responseStatus: number | null; responseLocator: string | null }> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select request_hash, response_status, response_locator
      from idempotency_keys
      where tenant_id = ${access.tenantId} and operation = ${operation} and idempotency_key = ${key}
      limit 1
    `,
  ]);
  const existing = (rows as Array<{ request_hash: string; response_status: number | null; response_locator: string | null }>)[0];
  if (!existing) return { outcome: "accept", responseStatus: null, responseLocator: null };
  if (existing.request_hash === fingerprint) {
    return { outcome: "replay", responseStatus: existing.response_status, responseLocator: existing.response_locator };
  }
  return { outcome: "conflict", responseStatus: null, responseLocator: null };
}

export async function storeIdempotency(
  access: Access,
  operation: string,
  key: string,
  fingerprint: string,
  responseStatus: number,
  responseLocator: string,
  ttlHours = 24,
): Promise<void> {
  await tenantTx(access, [
    sqlClient`
      insert into idempotency_keys (tenant_id, membership_id, operation, idempotency_key, request_hash, response_status, response_locator, expires_at)
      values (
        ${access.tenantId}, ${access.context.membershipId}, ${operation}, ${key}, ${fingerprint},
        ${responseStatus}, ${responseLocator}, now() + (${ttlHours} || ' hours')::interval
      )
      on conflict do nothing
    `,
  ]);
}
