import "server-only";
import { clearContextCache } from "@/server/identity/context-cache";

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { z } from "zod";
import { MODULE_CATALOG } from "@/lib/entitlements/catalog";
import { sqlClient } from "@/lib/db";
import type { PlatformAdmin } from "@/server/platform-admin/access";
import { enqueueKnowledgeSync } from "@/server/jobs/enqueue";
import { HttpError } from "@/server/platform/http";
import { actorStatements, createSaasAdminSchema, fingerprintOf, mapPlatformSqlError, platformAuditStatement } from "@/server/platform-control/role-grants";
import { canResetPasswordOf, PLATFORM_ROLE, PLATFORM_ROLE_CODES, saasAdminScopeProblem } from "@/server/platform-control/policy";
import { emailHmac, PlatformSecretsMissing } from "@/server/platform-control/crypto";
import { initialModuleStatements, validateInitialModules } from "@/server/entitlements/service";
import { ROLE_TEMPLATES } from "@/server/identity/role-templates";

const slug = z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use lowercase letters, numbers, and hyphens.").min(3).max(80);
const email = z.string().email().transform((value) => value.trim().toLowerCase());

export const createTenantSchema = z.object({
  name: z.string().trim().min(2).max(160),
  legalName: z.string().trim().min(2).max(220).optional(),
  slug,
  timezone: z.string().trim().min(1).max(80).default("Asia/Kolkata"),
  currency: z.string().regex(/^[A-Z]{3}$/).default("INR"),
  ownerName: z.string().trim().min(2).max(120),
  ownerEmail: email,
  /** Module keys to switch on; core modules are always on. Defaults to every core and standard module. */
  modules: z.array(z.string().trim().min(1).max(60)).max(60).optional(),
});

export const changeTenantStatusSchema = z.object({
  status: z.enum(["active", "suspended", "archived"]),
  reason: z.string().trim().min(8).max(500),
});

export const createTenantUserSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email,
  roleCodes: z.array(z.string().trim().min(1).max(80)).min(1).max(8),
});


type TenantRow = {
  id: string;
  name: string;
  slug: string;
  legal_name: string | null;
  default_currency: string;
  timezone: string;
  status: "active" | "suspended" | "archived";
  created_at: string;
  member_count: number;
  owner_name: string | null;
  owner_email: string | null;
};

function temporaryPassword() {
  return `${randomBytes(18).toString("base64url")}Aa1!`;
}

/**
 * Global queries for a verified platform principal. The actor settings let SQL enforce scope: every tenant read below
 * is filtered by platform.tenant_in_scope (a super admin sees only tenants it owns; out of scope reads as 404).
 */
async function platformTx<T>(admin: PlatformAdmin, statements: ReturnType<typeof sqlClient>[]) {
  const results = await sqlClient.transaction([
    sqlClient`select set_config('app.user_id', ${admin.userId ?? ""}, true)`,
    sqlClient`select set_config('app.platform_admin', 'true', true)`,
    ...actorStatements(admin),
    ...statements,
  ]);
  return results.slice(4) as T[];
}

/** Refuses an application account whose email is the break-glass operator's (no shadow account; same message as any refusal). */
async function assertEmailUsable(emailAddress: string) {
  let key: string;
  try {
    key = emailHmac(emailAddress).toString("hex");
  } catch (error) {
    if (error instanceof PlatformSecretsMissing) return;
    throw error;
  }
  const rows = (await sqlClient`select 1 as hit from platform.operators where email_hmac = decode(${key}, 'hex') limit 1`) as unknown[];
  if (rows.length) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "This email address cannot be used." });
}

export async function listPlatformTenants(admin: PlatformAdmin) {
  const [rows] = await platformTx<TenantRow[]>(admin, [
    sqlClient`
      select
        t.id, t.name, t.slug, t.legal_name, t.default_currency, t.timezone, t.status,
        t.created_at::text as created_at,
        count(m.id)::int as member_count,
        max(u.name) filter (where m.role = 'owner' and m.status = 'active') as owner_name,
        max(u.email) filter (where m.role = 'owner' and m.status = 'active') as owner_email
      from tenants t
      left join memberships m on m.tenant_id = t.id
      left join "user" u on u.id = m.user_id
      where platform.tenant_in_scope(t.id)
      group by t.id
      order by t.created_at desc
      limit 1000
    `,
  ]);
  return rows;
}

export async function createPlatformTenant(admin: PlatformAdmin, input: z.infer<typeof createTenantSchema>) {
  await assertEmailUsable(input.ownerEmail);
  const [slugRows, userRows] = await platformTx<unknown>(admin, [
    sqlClient`select id from tenants where slug = ${input.slug} limit 1`,
    sqlClient`select id, name, email from "user" where lower(email) = ${input.ownerEmail} limit 1`,
  ]);
  if ((slugRows as Array<{ id: string }>)[0]) {
    throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "That company URL slug is already in use." });
  }

  const existingOwner = (userRows as Array<{ id: string; name: string; email: string }>)[0];
  const tenantId = randomUUID();
  const membershipId = randomUUID();
  const ownerRoleId = randomUUID();
  const templateRoleIds = new Map(ROLE_TEMPLATES.map((template) => [template.code, randomUUID()]));
  const moduleKeys = validateInitialModules(input.modules ?? MODULE_CATALOG.filter((mod) => mod.tier !== "addon").map((mod) => mod.key));
  const userId = existingOwner?.id ?? randomUUID();
  const oneTimePassword = existingOwner ? null : temporaryPassword();
  const passwordHash = oneTimePassword ? await hashPassword(oneTimePassword) : null;
  const invitationHash = createHash("sha256").update(randomBytes(32)).digest("hex");

  await platformTx(admin, [
    ...(existingOwner ? [] : [
      sqlClient`insert into "user" (id, name, email, email_verified, status) values (${userId}, ${input.ownerName}, ${input.ownerEmail}, true, 'active')`,
      sqlClient`insert into account (id, account_id, provider_id, user_id, password) values (${randomUUID()}, ${userId}, 'credential', ${userId}, ${passwordHash})`,
    ]),
    sqlClient`insert into tenants (id, name, slug, legal_name, default_currency, timezone, status) values (${tenantId}, ${input.name}, ${input.slug}, ${input.legalName ?? null}, ${input.currency}, ${input.timezone}, 'active')`,
    sqlClient`insert into memberships (id, tenant_id, user_id, role, status) values (${membershipId}, ${tenantId}, ${userId}, 'owner', 'active')`,
    sqlClient`insert into tenant_settings (tenant_id, locale, timezone, currency) values (${tenantId}, 'en-IN', ${input.timezone}, ${input.currency})`,
    sqlClient`insert into roles (id, tenant_id, code, name, system_managed) values (${ownerRoleId}, ${tenantId}, 'owner', 'Workspace Owner', true)`,
    ...ROLE_TEMPLATES.map((template) => sqlClient`insert into roles (id, tenant_id, code, name, system_managed) values (${templateRoleIds.get(template.code)}, ${tenantId}, ${template.code}, ${template.name}, true)`),
    sqlClient`insert into role_permissions (tenant_id, role_id, permission_id) select ${tenantId}, ${ownerRoleId}, id from permissions where status = 'active'`,
    ...ROLE_TEMPLATES.map((template) => sqlClient`
      insert into role_permissions (tenant_id, role_id, permission_id)
      select ${tenantId}, ${templateRoleIds.get(template.code)}, id from permissions
      where status = 'active' and permission_key like any(${[...template.include]}::text[])
        and not (permission_key like any(${[...template.exclude]}::text[]))
    `),
    ...initialModuleStatements(tenantId, admin.userId, moduleKeys),
    sqlClient`insert into membership_roles (tenant_id, membership_id, role_id) values (${tenantId}, ${membershipId}, ${ownerRoleId})`,
    sqlClient`insert into invitations (id, tenant_id, email, token_hash, status, invited_by_user_id, accepted_user_id, expires_at, accepted_at) values (${randomUUID()}, ${tenantId}, ${input.ownerEmail}, ${invitationHash}, 'accepted', ${admin.userId}, ${userId}, now() + interval '1 day', now())`,
    sqlClient`insert into audit_events (tenant_id, actor_user_id, action, entity_type, entity_id, reason, after) values (${tenantId}, ${admin.userId}, 'platform.tenant_create', 'tenant', ${tenantId}, 'Platform administrator provisioned client company', ${JSON.stringify({ name: input.name, slug: input.slug, ownerEmail: input.ownerEmail, existingOwner: Boolean(existingOwner) })}::jsonb)`,
    platformAuditStatement("platform.tenant_create", "tenant", tenantId, null, { slug: input.slug }),
  ]);

  await enqueueKnowledgeSync(tenantId, "company_created");
  return { id: tenantId, name: input.name, slug: input.slug, ownerEmail: input.ownerEmail, modules: moduleKeys, oneTimePassword, reusedExistingUser: Boolean(existingOwner) };
}

/** One organisation's summary for the platform console; 404 when it does not exist. */
export async function getPlatformTenant(admin: PlatformAdmin, tenantId: string) {
  const [rows] = await platformTx<Array<Pick<TenantRow, "id" | "name" | "slug" | "status" | "legal_name" | "timezone" | "default_currency">>>(admin, [
    sqlClient`select id, name, slug, status, legal_name, timezone, default_currency from tenants where id = ${tenantId} and platform.tenant_in_scope(id) limit 1`,
  ]);
  if (!rows[0]) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  return rows[0];
}

export async function changePlatformTenantStatus(admin: PlatformAdmin, tenantId: string, input: z.infer<typeof changeTenantStatusSchema>) {
  // Roles, permissions, memberships or entitlements change: resolved access contexts are stale.
  clearContextCache();
  const [currentRows] = await platformTx<Array<Pick<TenantRow, "id" | "name" | "status">>>(admin, [
    sqlClient`select id, name, status from tenants where id = ${tenantId} and platform.tenant_in_scope(id) limit 1`,
  ]);
  const current = currentRows[0];
  if (!current) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  if (current.status === input.status) return { ...current, unchanged: true };

  await platformTx(admin, [
    sqlClient`update tenants set status = ${input.status}, updated_at = now() where id = ${tenantId}`,
    sqlClient`insert into audit_events (tenant_id, actor_user_id, action, entity_type, entity_id, reason, before, after) values (${tenantId}, ${admin.userId}, 'platform.tenant_status_change', 'tenant', ${tenantId}, ${input.reason}, ${JSON.stringify({ status: current.status })}::jsonb, ${JSON.stringify({ status: input.status })}::jsonb)`,
    platformAuditStatement("platform.tenant_status_change", "tenant", tenantId, input.reason, { from: current.status, to: input.status }),
  ]);
  return { id: current.id, name: current.name, status: input.status, unchanged: false };
}

export async function listPlatformTenantUsers(admin: PlatformAdmin, tenantId: string) {
  const [tenantRows, roleRows, memberRows] = await platformTx<unknown>(admin, [
    sqlClient`select id, name, status from tenants where id = ${tenantId} and platform.tenant_in_scope(id) limit 1`,
    sqlClient`select code, name from roles where tenant_id = ${tenantId} and status = 'active' order by system_managed desc, name`,
    sqlClient`
      select m.id as membership_id, u.id as user_id, u.name, u.email, m.status,
        coalesce(array_agg(distinct r.code) filter (where r.code is not null and mr.revoked_at is null), '{}') as role_codes
      from memberships m
      join "user" u on u.id = m.user_id
      left join membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
      left join roles r on r.id = mr.role_id and r.tenant_id = m.tenant_id
      where m.tenant_id = ${tenantId} and not platform.principal_hidden(u.id)
      group by m.id, u.id
      order by u.name
      limit 500
    `,
  ]);
  if (!(tenantRows as Array<{ id: string }>)[0]) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  return { tenant: (tenantRows as Array<{ id: string; name: string; status: string }>)[0], roles: roleRows, members: memberRows };
}

/** Legal entities of one company (names only, for the demo-data scope pickers). Read-only; platform principals only. */
export async function listPlatformTenantLegalEntities(admin: PlatformAdmin, tenantId: string) {
  const [tenantRows, entityRows] = await platformTx<unknown>(admin, [
    sqlClient`select id from tenants where id = ${tenantId} and platform.tenant_in_scope(id) limit 1`,
    sqlClient`select id, coalesce(legal_name, '') as name from legal_entities where tenant_id = ${tenantId} order by legal_name nulls last limit 200`,
  ]);
  if (!(tenantRows as Array<{ id: string }>)[0]) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  return entityRows as Array<{ id: string; name: string }>;
}

export async function createPlatformTenantUser(admin: PlatformAdmin, tenantId: string, input: z.infer<typeof createTenantUserSchema>) {
  // Roles, permissions, memberships or entitlements change: resolved access contexts are stale.
  clearContextCache();
  await assertEmailUsable(input.email);
  if (input.roleCodes.some((code) => code === "owner") && (admin.kind === "super_admin" || admin.kind === "saas_admin")) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "Only the platform owner can add company owners." });
  }
  const [tenantRows, roleRows, userRows] = await platformTx<unknown>(admin, [
    sqlClient`select id, name, status from tenants where id = ${tenantId} and platform.tenant_in_scope(id) limit 1`,
    sqlClient`select id, code from roles where tenant_id = ${tenantId} and code = any(${input.roleCodes}) and status = 'active'`,
    sqlClient`select id from "user" where lower(email) = ${input.email} limit 1`,
  ]);
  const tenant = (tenantRows as Array<{ id: string; name: string; status: string }>)[0];
  if (!tenant) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  if (tenant.status !== "active") throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "Reactivate the company before adding users." });
  const roles = roleRows as Array<{ id: string; code: string }>;
  const foundCodes = new Set(roles.map((role) => role.code));
  const unknownCodes = input.roleCodes.filter((code) => !foundCodes.has(code));
  if (unknownCodes.length) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: `Unknown role codes: ${unknownCodes.join(", ")}.` });

  const existingUser = (userRows as Array<{ id: string }>)[0];
  const userId = existingUser?.id ?? randomUUID();
  const [membershipRows] = await platformTx<Array<{ id: string }>>(admin, [
    sqlClient`select id from memberships where tenant_id = ${tenantId} and user_id = ${userId} limit 1`,
  ]);
  if (membershipRows[0]) throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "This user already belongs to the company." });

  const membershipId = randomUUID();
  const oneTimePassword = existingUser ? null : temporaryPassword();
  const passwordHash = oneTimePassword ? await hashPassword(oneTimePassword) : null;
  const invitationHash = createHash("sha256").update(randomBytes(32)).digest("hex");
  await platformTx(admin, [
    ...(existingUser ? [] : [
      sqlClient`insert into "user" (id, name, email, email_verified, status) values (${userId}, ${input.name}, ${input.email}, true, 'active')`,
      sqlClient`insert into account (id, account_id, provider_id, user_id, password) values (${randomUUID()}, ${userId}, 'credential', ${userId}, ${passwordHash})`,
    ]),
    sqlClient`insert into memberships (id, tenant_id, user_id, role, status) values (${membershipId}, ${tenantId}, ${userId}, 'employee', 'active')`,
    ...roles.map((role) => sqlClient`insert into membership_roles (tenant_id, membership_id, role_id) values (${tenantId}, ${membershipId}, ${role.id})`),
    sqlClient`insert into invitations (id, tenant_id, email, token_hash, status, invited_by_user_id, accepted_user_id, expires_at, accepted_at) values (${randomUUID()}, ${tenantId}, ${input.email}, ${invitationHash}, 'accepted', ${admin.userId}, ${userId}, now() + interval '1 day', now())`,
    sqlClient`insert into audit_events (tenant_id, actor_user_id, action, entity_type, entity_id, reason, after) values (${tenantId}, ${admin.userId}, 'platform.user_provision', 'membership', ${membershipId}, 'Platform administrator provisioned tenant user', ${JSON.stringify({ email: input.email, roleCodes: input.roleCodes, existingUser: Boolean(existingUser) })}::jsonb)`,
    platformAuditStatement("platform.user_provision", "membership", membershipId, null, { tenantId, roleCodes: input.roleCodes }),
  ]);
  return { membershipId, userId, tenantId, tenantName: tenant.name, email: input.email, roleCodes: input.roleCodes, oneTimePassword, reusedExistingUser: Boolean(existingUser) };
}

/**
 * Issues a new one-time password for a member of an organisation and signs them out everywhere.
 * For an owner who lost the password shown at creation, or any member without email delivery.
 */
export async function resetPlatformTenantUserPassword(admin: PlatformAdmin, tenantId: string, membershipId: string) {
  const [rows] = await platformTx<Array<{ user_id: string; email: string }>>(admin, [
    sqlClient`
      select u.id as user_id, u.email from memberships m join "user" u on u.id = m.user_id
      where m.id = ${membershipId} and m.tenant_id = ${tenantId} and platform.tenant_in_scope(m.tenant_id)
        and not platform.principal_hidden(u.id) limit 1
    `,
  ]);
  const member = rows[0];
  if (!member) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "That member does not belong to this company." });
  const oneTimePassword = temporaryPassword();
  const passwordHash = await hashPassword(oneTimePassword);
  await platformTx(admin, [
    sqlClient`
      insert into account (id, account_id, provider_id, user_id, password)
      values (${randomUUID()}, ${member.user_id}, 'credential', ${member.user_id}, ${passwordHash})
      on conflict (provider_id, account_id) do update set password = excluded.password, updated_at = now()
    `,
    sqlClient`delete from session where user_id = ${member.user_id}`,
    sqlClient`insert into audit_events (tenant_id, actor_user_id, action, entity_type, entity_id, reason) values (${tenantId}, ${admin.userId}, 'platform.user_password_reset', 'membership', ${membershipId}, 'Platform administrator issued a one-time password')`,
    platformAuditStatement("platform.user_password_reset", "membership", membershipId, null, { tenantId }),
  ]);
  return { email: member.email, oneTimePassword };
}

/**
 * Issue a one-time password for a platform principal (L1–L3) and end its sessions. The target must be visible to the
 * actor (platform.v_role_grants) and strictly below it (canResetPasswordOf); otherwise it reads as 404, so higher levels
 * stay invisible.
 */
export async function resetPlatformPrincipalPassword(admin: PlatformAdmin, userId: string) {
  const [rows] = await platformTx<Array<{ role_code: string; email: string }>>(admin, [
    sqlClient`select g.role_code, u.email from platform.v_role_grants g join "user" u on u.id = g.user_id where g.user_id = ${userId} limit 1`,
  ]);
  const target = rows[0];
  const role = PLATFORM_ROLE_CODES.find((code) => code === target?.role_code) ?? null;
  if (!target || !role || !canResetPasswordOf(admin.kind, role)) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "That account was not found." });
  const oneTimePassword = temporaryPassword();
  const passwordHash = await hashPassword(oneTimePassword);
  await platformTx(admin, [
    sqlClient`
      insert into account (id, account_id, provider_id, user_id, password)
      values (${randomUUID()}, ${userId}, 'credential', ${userId}, ${passwordHash})
      on conflict (provider_id, account_id) do update set password = excluded.password, updated_at = now()
    `,
    sqlClient`delete from session where user_id = ${userId}`,
    platformAuditStatement("platform.principal_password_reset", "user", userId, null, { roleCode: role }),
  ]);
  return { email: target.email, oneTimePassword };
}

/** Records a platform operator opening another company's Access Control Studio (cross-tenant read). */
export async function auditPlatformStudioSwitch(admin: PlatformAdmin, tenantId: string, resource: string) {
  await platformTx(admin, [
    sqlClient`insert into audit_events (tenant_id, actor_user_id, action, entity_type, entity_id, reason, after) values (${tenantId}, ${admin.userId}, 'platform.studio_tenant_switch', 'tenant', ${tenantId}, 'Platform administrator viewed company access', ${JSON.stringify({ resource, actorRef: admin.actorRef, principal: admin.kind })}::jsonb)`,
  ]);
}

/** Only what the read-only cross-company view renders (data minimisation). */
export type PlatformMemberSummary = { id: string; status: string; name: string; email: string | null; roleNames: string[] };
export type PlatformRoleSummary = { id: string; code: string; name: string; status: string; systemManaged: boolean; memberCount: number };

/** Read-only member list of one company for the platform operator (scoped by tenant membership, never email domain). */
export async function listPlatformTenantMemberSummaries(admin: PlatformAdmin, tenantId: string): Promise<PlatformMemberSummary[]> {
  const [tenantRows, rows] = await platformTx<unknown>(admin, [
    sqlClient`select id from tenants where id = ${tenantId} and platform.tenant_in_scope(id) limit 1`,
    sqlClient`
      select m.id, m.status, coalesce(nullif(u.name, ''), u.email, '') as name, u.email,
        coalesce(array_agg(distinct r.name) filter (where r.name is not null), '{}') as role_names
      from memberships m
      join "user" u on u.id = m.user_id
      left join membership_roles mr on mr.tenant_id = m.tenant_id and mr.membership_id = m.id
        and mr.revoked_at is null and mr.valid_from <= now() and (mr.valid_to is null or mr.valid_to > now())
      left join roles r on r.tenant_id = m.tenant_id and r.id = mr.role_id and r.status = 'active'
      where m.tenant_id = ${tenantId} and not platform.principal_hidden(u.id)
      group by m.id, u.id
      order by name asc, m.id asc
      limit 500
    `,
  ]);
  if (!(tenantRows as unknown[])[0]) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  return (rows as Array<{ id: string; status: string; name: string; email: string | null; role_names: string[] }>).map((row) => ({
    id: row.id, status: row.status, name: row.name, email: row.email, roleNames: row.role_names,
  }));
}

/** Read-only role list of one company for the platform operator. */
export async function listPlatformTenantRoles(admin: PlatformAdmin, tenantId: string): Promise<PlatformRoleSummary[]> {
  const [tenantRows, rows] = await platformTx<unknown>(admin, [
    sqlClient`select id from tenants where id = ${tenantId} and platform.tenant_in_scope(id) limit 1`,
    sqlClient`
      select r.id, r.code, r.name, r.status, r.system_managed,
        (select count(distinct mr.membership_id) from membership_roles mr where mr.tenant_id = r.tenant_id and mr.role_id = r.id and mr.revoked_at is null)::int as member_count
      from roles r
      where r.tenant_id = ${tenantId} and r.status = 'active'
      order by r.system_managed desc, r.name
    `,
  ]);
  if (!(tenantRows as unknown[])[0]) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  return (rows as Array<{ id: string; code: string; name: string; status: string; system_managed: boolean; member_count: number }>).map((row) => ({ id: row.id, code: row.code, name: row.name, status: row.status, systemManaged: row.system_managed, memberCount: Number(row.member_count) }));
}

export type SaasAdminRow = { userId: string; name: string; email: string; scopeTenantId: string | null; scopeTenantName: string | null; grantedAt: string };

/** Active SaaS admins the viewer may see (platform.v_role_grants: owner/supreme all; super admin those scoped to its companies). */
export async function listSaasAdmins(admin: PlatformAdmin): Promise<SaasAdminRow[]> {
  const [rows] = await platformTx<Array<{ user_id: string; name: string; email: string; scope_tenant_id: string | null; tenant_name: string | null; granted_at: string | Date }>>(admin, [
    sqlClient`
      select g.user_id, u.name, u.email, g.scope_tenant_id, t.name as tenant_name, g.granted_at
      from platform.v_role_grants g
      join "user" u on u.id = g.user_id
      left join tenants t on t.id = g.scope_tenant_id
      where g.role_code = ${PLATFORM_ROLE.saasAdmin}
      order by u.email asc
      limit 500
    `,
  ]);
  return rows.map((row) => ({ userId: row.user_id, name: row.name, email: row.email, scopeTenantId: row.scope_tenant_id, scopeTenantName: row.tenant_name, grantedAt: new Date(row.granted_at).toISOString() }));
}

export type CreateSaasAdminResult = { userId: string; changed: boolean; reusedExistingUser: boolean; oneTimePassword: string | null };

/**
 * Create or invite a SaaS admin (ADR NEW_0018 amendment L3): a new email gets an application account (one-time
 * password returned once, never stored in clear), an existing active user is reused; the grant, the company-scope
 * check, the delegation check and the audit row happen in platform.grant_role_scoped, in the same transaction.
 */
export async function createSaasAdmin(admin: PlatformAdmin, input: z.infer<typeof createSaasAdminSchema>, idempotencyKey: string): Promise<CreateSaasAdminResult> {
  await assertEmailUsable(input.email);
  if (saasAdminScopeProblem(admin.kind, input.tenantId)) {
    throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "Choose one of your companies as the SaaS admin's scope." });
  }
  const [tenantRows, userRows] = await platformTx<unknown>(admin, [
    sqlClient`select id from tenants where ${input.tenantId}::uuid is not null and id = ${input.tenantId}::uuid and platform.tenant_in_scope(id) limit 1`,
    sqlClient`select id from "user" where lower(email) = ${input.email} limit 1`,
  ]);
  if (input.tenantId && !(tenantRows as Array<{ id: string }>)[0]) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
  const existing = (userRows as Array<{ id: string }>)[0];
  const userId = existing?.id ?? randomUUID();
  const oneTimePassword = existing ? null : temporaryPassword();
  const passwordHash = oneTimePassword ? await hashPassword(oneTimePassword) : null;
  const fingerprint = fingerprintOf({ op: "grant_saas_admin", email: input.email, name: input.name, tenantId: input.tenantId, reason: input.reason });
  let results: unknown[];
  try {
    results = await platformTx<unknown>(admin, [
      ...(existing ? [] : [
        sqlClient`insert into "user" (id, name, email, email_verified, status) values (${userId}, ${input.name}, ${input.email}, true, 'active')`,
        sqlClient`insert into account (id, account_id, provider_id, user_id, password) values (${randomUUID()}, ${userId}, 'credential', ${userId}, ${passwordHash})`,
      ]),
      sqlClient`select platform.grant_role_scoped(${userId}, ${PLATFORM_ROLE.saasAdmin}, ${input.tenantId}::uuid, ${input.reason}, ${idempotencyKey}, ${fingerprint}) as changed`,
    ]);
  } catch (error) {
    return mapPlatformSqlError(error);
  }
  const changed = (results[results.length - 1] as Array<{ changed: boolean }>)[0]?.changed === true;
  return { userId, changed, reusedExistingUser: Boolean(existing), oneTimePassword: changed ? oneTimePassword : null };
}
