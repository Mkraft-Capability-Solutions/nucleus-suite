import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { sqlClient } from "@/lib/db";
import type { PlatformAdmin } from "@/server/platform-admin/access";
import { HttpError } from "@/server/platform/http";
import { PLATFORM_ROLE, PLATFORM_ROLE_CODES, type PlatformRoleCode } from "./policy";

/**
 * Control-plane role grants (ADR NEW_0018). Reads go through the scoped view platform.v_role_grants; writes through
 * the SECURITY DEFINER functions platform.grant_role / revoke_role / assign_tenant_owner, which re-check delegation
 * (strictly lower level only, no self-grant, last-owner guard), append the audit row and replay on Idempotency-Key.
 */

const roleCode = z.enum(PLATFORM_ROLE_CODES as [PlatformRoleCode, ...PlatformRoleCode[]]);
export const grantRoleSchema = z.object({
  email: z.email().max(320).transform((value) => value.trim().toLowerCase()),
  roleCode,
});
export const revokeRoleSchema = z.object({
  roleCode,
  /** Only for a super admin who still owns tenants: move them to this super admin, or null = back to the platform owner. */
  reassignTo: z.string().min(1).max(64).nullable().optional(),
});
export const assignOwnerSchema = z.object({ ownerUserId: z.string().min(1).max(64).nullable() });

/** Reason bounds shared by the SaaS admin grant and revoke (UI mirrors them). */
export const SAAS_ADMIN_REASON = { min: 8, max: 500 } as const;
const reason = z.string().trim().min(SAAS_ADMIN_REASON.min).max(SAAS_ADMIN_REASON.max);

/** Create or invite a SaaS admin (L3): the user is created when the email is new; `tenantId` null = every company. */
export const createSaasAdminSchema = z.object({
  email: z.email().max(320).transform((value) => value.trim().toLowerCase()),
  name: z.string().trim().min(2).max(120),
  tenantId: z.guid().nullable().default(null),
  reason,
});
export const revokeSaasAdminSchema = z.object({ reason });

export type RoleGrant = { userId: string; name: string; email: string; roleCode: PlatformRoleCode; roleLabel: string; grantedAt: string };

type GrantRow = { user_id: string; name: string; email: string; role_code: PlatformRoleCode; display_name: string; granted_at: string | Date };

export const fingerprintOf = (payload: unknown) => createHash("sha256").update(JSON.stringify(payload)).digest("hex");

/**
 * Statements that hand the database the session proof (must precede every scoped read or write). The database derives
 * the actor from it (platform.current_actor, migration 0057); a caller-supplied actor is never trusted. Two entries so
 * existing result offsets stay stable. `script` is ignored by the database on app_runtime sessions.
 */
export const actorStatements = (admin: PlatformAdmin) => [
  sqlClient`select set_config('app.platform_proof', ${admin.proof ?? ""}, true)`,
  sqlClient`select set_config('app.platform_script', ${admin.script ?? ""}, true)`,
];

const SQL_ERRORS: Record<string, { status: number; code: string; message: string; retryable?: boolean }> = {
  BAD_TOTP: { status: 401, code: "UNAUTHORIZED", message: "The authenticator code is not valid." },
  ALREADY_ENROLLED: { status: 409, code: "CONFLICT", message: "An authenticator is already set up for this account." },
  MFA_SETUP_REQUIRED: { status: 409, code: "MFA_SETUP_REQUIRED", message: "Set up an authenticator first." },
  RATE_LIMITED: { status: 429, code: "RATE_LIMITED", message: "Too many attempts. Try again later.", retryable: true },
  FORBIDDEN: { status: 403, code: "FORBIDDEN", message: "Your role cannot grant or revoke this platform role." },
  SELF_GRANT: { status: 403, code: "FORBIDDEN", message: "You cannot change your own platform role." },
  NOT_FOUND: { status: 404, code: "NOT_FOUND", message: "Not found." },
  HAS_OTHER_ROLE: { status: 409, code: "CONFLICT", message: "This user already holds another platform role." },
  LAST_OWNER: { status: 409, code: "LAST_OWNER", message: "The last platform owner cannot be revoked." },
  OWNS_TENANTS: { status: 409, code: "OWNS_TENANTS", message: "Reassign this super admin's companies before revoking the role." },
  OWNER_NOT_SUPER_ADMIN: { status: 422, code: "POLICY_VIOLATION", message: "A company can only be assigned to an active super admin." },
  SCOPE_INVALID: { status: 422, code: "POLICY_VIOLATION", message: "A company scope applies only to a SaaS admin, and the company must exist." },
  SCOPE_REQUIRED: { status: 422, code: "POLICY_VIOLATION", message: "Choose one of your companies as the SaaS admin's scope." },
  IDEMPOTENCY_KEY_REUSED: { status: 409, code: "IDEMPOTENCY_KEY_REUSED", message: "This Idempotency-Key was already used with a different payload." },
};

/** Maps the control-plane functions' RAISE codes to Problem Details; anything else propagates. */
export function mapPlatformSqlError(error: unknown): never {
  const candidate = error as { message?: string; code?: string; cause?: { message?: string; code?: string } };
  const message = candidate?.cause?.message ?? candidate?.message ?? "";
  const sqlstate = candidate?.cause?.code ?? candidate?.code ?? "";
  const known = /^P04\d\d$/.test(sqlstate) ? SQL_ERRORS[message.trim()] : undefined;
  if (known) throw new HttpError(known);
  if (sqlstate === "23505") throw new HttpError(SQL_ERRORS.HAS_OTHER_ROLE!);
  throw error;
}

/** Active grants the viewer may see (owner and supreme: all; super admin: itself). Bounded. */
export async function listRoleGrants(admin: PlatformAdmin): Promise<RoleGrant[]> {
  const results = (await sqlClient.transaction([
    ...actorStatements(admin),
    sqlClient`
      select g.user_id, u.name, u.email, g.role_code, g.display_name, g.granted_at
      from platform.v_role_grants g join "user" u on u.id = g.user_id
      order by g.level asc, u.email asc limit 500
    `,
  ])) as [unknown, unknown, GrantRow[]];
  return results[2].map((row) => ({ userId: row.user_id, name: row.name, email: row.email, roleCode: row.role_code, roleLabel: row.display_name, grantedAt: new Date(row.granted_at).toISOString() }));
}

async function callFunction(admin: PlatformAdmin, statement: ReturnType<typeof sqlClient>): Promise<boolean> {
  try {
    const results = (await sqlClient.transaction([...actorStatements(admin), statement])) as [unknown, unknown, Array<{ changed: boolean }>];
    return results[2][0]?.changed === true;
  } catch (error) {
    return mapPlatformSqlError(error);
  }
}

/** Grant a platform role to an existing, active application user (found by email). */
export async function grantRole(admin: PlatformAdmin, input: z.infer<typeof grantRoleSchema>, idempotencyKey: string): Promise<{ changed: boolean; userId: string }> {
  const users = (await sqlClient`select id from "user" where lower(email) = ${input.email} limit 1`) as Array<{ id: string }>;
  const subject = users[0];
  if (!subject) throw new HttpError(SQL_ERRORS.NOT_FOUND!);
  const fingerprint = fingerprintOf({ op: "grant", ...input });
  const changed = await callFunction(admin, sqlClient`select platform.grant_role(${subject.id}, ${input.roleCode}, ${idempotencyKey}, ${fingerprint}) as changed`);
  return { changed, userId: subject.id };
}

export async function revokeRole(admin: PlatformAdmin, userId: string, input: z.infer<typeof revokeRoleSchema>, idempotencyKey: string): Promise<{ changed: boolean }> {
  const fingerprint = fingerprintOf({ op: "revoke", userId, ...input });
  const reassign = input.reassignTo !== undefined;
  const changed = await callFunction(admin, sqlClient`select platform.revoke_role(${userId}, ${input.roleCode}, ${reassign}, ${input.reassignTo ?? null}, ${idempotencyKey}, ${fingerprint}) as changed`);
  return { changed };
}

/** Revoke a SaaS admin with a reason. A super admin may revoke only SaaS admins scoped to a company it owns (else 404). */
export async function revokeSaasAdmin(admin: PlatformAdmin, userId: string, input: z.infer<typeof revokeSaasAdminSchema>, idempotencyKey: string): Promise<{ changed: boolean }> {
  const fingerprint = fingerprintOf({ op: "revoke_saas_admin", userId, ...input });
  const changed = await callFunction(admin, sqlClient`select platform.revoke_role_reasoned(${userId}, ${PLATFORM_ROLE.saasAdmin}, false, ${null}, ${input.reason}, ${idempotencyKey}, ${fingerprint}) as changed`);
  return { changed };
}

/** Assign or transfer a company to a super admin (null = held by the platform owner). Supreme and owner only. */
export async function assignTenantOwner(admin: PlatformAdmin, tenantId: string, input: z.infer<typeof assignOwnerSchema>, idempotencyKey: string): Promise<{ changed: boolean }> {
  const fingerprint = fingerprintOf({ op: "assign_owner", tenantId, ...input });
  const changed = await callFunction(admin, sqlClient`select platform.assign_tenant_owner(${tenantId}::uuid, ${input.ownerUserId}, ${idempotencyKey}, ${fingerprint}) as changed`);
  return { changed };
}

export type PlatformAuditRow = { id: string; actorKind: string; action: string; targetType: string; targetId: string; reason: string | null; createdAt: string };

/** Audit rows the viewer may see (supreme rows are visible to the supreme admin only: D7). Total from the same view. */
export async function listPlatformAudit(admin: PlatformAdmin, page: { limit: number; before?: string }) {
  const before = page.before && !Number.isNaN(Date.parse(page.before)) ? new Date(page.before).toISOString() : null;
  const results = (await sqlClient.transaction([
    ...actorStatements(admin),
    sqlClient`
      select id, actor_kind, action, target_type, target_id, reason, created_at from platform.v_audit_events
      where (${before}::timestamptz is null or created_at < ${before}::timestamptz)
      order by created_at desc, id desc limit ${page.limit}
    `,
    sqlClient`select count(*)::int as total from platform.v_audit_events`,
  ])) as [unknown, unknown, Array<{ id: string; actor_kind: string; action: string; target_type: string; target_id: string; reason: string | null; created_at: string | Date }>, Array<{ total: number }>];
  const rows: PlatformAuditRow[] = results[2].map((row) => ({ id: row.id, actorKind: row.actor_kind, action: row.action, targetType: row.target_type, targetId: row.target_id, reason: row.reason, createdAt: new Date(row.created_at).toISOString() }));
  return { rows, total: Number(results[3][0]?.total ?? 0) };
}

/**
 * Append one control-plane audit row through platform.append_audit: the actor comes from the session proof set by
 * `actorStatements` earlier in the same transaction, never from the caller.
 */
export function platformAuditStatement(action: string, targetType: string, targetId: string, reason: string | null, detail: Record<string, unknown>) {
  return sqlClient`select platform.append_audit(${action}, ${targetType}, ${targetId}, ${reason}, ${JSON.stringify(detail)}::jsonb, null, null)`;
}
