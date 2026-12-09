import "server-only";
import { cached, sessionKey } from "@/server/identity/context-cache";
import { FULL_ACCESS_ROLE_CODES, FullAccessPermissions, isFullAccessRole } from "./full-access";

import { auth } from "@/lib/auth";
import { databaseConfigured, sqlClient } from "@/lib/db";
import type { AuthorizationContext } from "@/server/identity/authorization";
import { primeEntitlementRows, type StoredRow } from "@/server/entitlements/service";
import { personaUser, viewAsTarget } from "@/server/identity/view-as";

/** Why an identity lookup refused; stable codes the shell branches on (no message parsing). */
export type IdentityReason = "unauthenticated" | "no_membership" | "not_a_member" | "tenant_selection_required" | "unavailable";

export class IdentityError extends Error {
  readonly reason: IdentityReason;
  constructor(message: string, readonly status: 401 | 403 | 409 | 503, reason?: IdentityReason) {
    super(message);
    this.reason = reason ?? (status === 401 ? "unauthenticated" : status === 503 ? "unavailable" : status === 409 ? "tenant_selection_required" : "no_membership");
  }
}

type MembershipRow = {
  membership_id: string;
  tenant_id: string;
  tenant_name: string;
  tenant_slug: string;
  employee_id: string | null;
};

type ContextRow = Pick<MembershipRow, "membership_id" | "tenant_id" | "employee_id"> & {
  role_codes: string[] | null;
  role_details: Array<{ code: string; name: string }> | null;
  permission_keys: string[] | null;
};

export type TenantMembership = {
  membershipId: string;
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  employeeId: string | null;
};

/** Tenant roles whose members hold every active permission in their own organisation. */
// Owner and super_admin roles hold every permission (see full-access.ts; owner directive over ADR NEW_0018 D5).
const OWNER_ROLE_CODES = FULL_ACCESS_ROLE_CODES;

function toMembership(row: MembershipRow): TenantMembership {
  return {
    membershipId: row.membership_id,
    tenantId: row.tenant_id,
    tenantName: row.tenant_name,
    tenantSlug: row.tenant_slug,
    employeeId: row.employee_id,
  };
}

async function tenantMembershipsForUser(userId: string): Promise<TenantMembership[]> {
  const [, rows] = await sqlClient.transaction([
    sqlClient`select set_config('app.user_id', ${userId}, true)`,
    sqlClient`
      select m.id as membership_id, t.id as tenant_id, t.name as tenant_name, t.slug as tenant_slug, m.employee_id
      from memberships m
      join tenants t on t.id = m.tenant_id
      where m.user_id = ${userId} and m.status = 'active' and t.status = 'active'
      order by t.name asc
    `,
  ]);

  return (rows as MembershipRow[]).map(toMembership);
}

/** The signed-in user's id from the Better Auth session. No session, no identity. */
export async function sessionUserId(headers: Headers): Promise<string> {
  if (!databaseConfigured) throw new IdentityError("Identity storage is not configured", 503, "unavailable");
  const currentSession = await auth.api.getSession({ headers }).catch(() => null);
  if (currentSession?.user?.id) return currentSession.user.id;
  throw new IdentityError("Authentication required", 401, "unauthenticated");
}

export async function listTenantMemberships(headers: Headers): Promise<TenantMembership[]> {
  const session = sessionKey(headers);
  const load = async () => tenantMembershipsForUser(await sessionUserId(headers));
  return session ? cached(`memberships:${session}`, [`session:${session}`], load) : load();
}

/**
 * Authorization context for the signed-in user in one tenant.
 *
 * `tenantId` is the tenant the caller selected (the server-set active-tenant cookie or an explicit switch); it is
 * honoured only when the signed-in user is an active member of it. Without a valid selection the user's membership is
 * used only when it is unambiguous (exactly one); with several, 409 `tenant_selection_required` asks the shell to
 * choose. There is no "first tenant" fallback. A strict call (switching tenant) to a non-member tenant gets 403
 * `not_a_member`; a user without any active membership gets 403 `no_membership`.
 */
export async function resolveAuthorizationContext(
  headers: Headers,
  tenantId: string | null,
  options: { strict?: boolean } = {},
): Promise<AuthorizationContext> {
  // Same session + same requested tenant within the TTL: reuse the resolved context (see context-cache).
  const session = sessionKey(headers);
  if (!session) return loadAuthorizationContext(headers, tenantId, options);
  // The view-as target is part of the key: a demo login viewing as another member never reuses another view's context.
  const context = await cached(`authz:${session}:${tenantId ?? "-"}:${options.strict ? 1 : 0}:${viewAsTarget(headers) ?? "-"}`, [`session:${session}`], () => loadAuthorizationContext(headers, tenantId, options));
  return context;
}

async function loadAuthorizationContext(
  headers: Headers,
  tenantId: string | null,
  options: { strict?: boolean },
): Promise<AuthorizationContext> {
  const realUserId = await sessionUserId(headers);
  // Demo "view as": honoured only when the database allows it for this real user (migration 0078) and the persona
  // belongs to the requested company; any other cookie value is ignored and the real user is used.
  const target = viewAsTarget(headers);
  const persona = target ? await personaUser(realUserId, target) : null;
  const viewedBy = persona && (!tenantId || persona.tenantId === tenantId) ? realUserId : null;
  const userId = viewedBy && persona ? persona.userId : realUserId;
  // ONE round trip for the whole identity path: memberships, the chosen membership's tenant context
  // (set from the membership row inside the same transaction, so RLS applies to every later
  // statement), roles + permissions (all active permissions for owner roles) and the tenant's
  // entitlement rows, which prime the entitlement cache for the same request.
  const [, membershipRows, , , contextRows, featureRows] = (await sqlClient.transaction([
    sqlClient`select set_config('app.user_id', ${userId}, true)`,
    sqlClient`
      select m.id as membership_id, t.id as tenant_id, t.name as tenant_name, t.slug as tenant_slug, m.employee_id
      from memberships m
      join tenants t on t.id = m.tenant_id
      where m.user_id = ${userId} and m.status = 'active' and t.status = 'active'
      order by t.name asc
    `,
    sqlClient`
      select set_config('app.tenant_id', coalesce((
        select m.tenant_id::text from memberships m join tenants t on t.id = m.tenant_id
        where m.user_id = ${userId} and m.status = 'active' and t.status = 'active'
          -- Only the selected tenant, or the single membership; never "first by name" (the TS check refuses then too).
          and (m.tenant_id::text = ${tenantId ?? ""} or (
            not exists (select 1 from memberships s join tenants st on st.id = s.tenant_id
              where s.user_id = ${userId} and s.status = 'active' and st.status = 'active' and s.tenant_id::text = ${tenantId ?? ""})
            and (select count(*) from memberships c join tenants ct on ct.id = c.tenant_id
              where c.user_id = ${userId} and c.status = 'active' and ct.status = 'active') = 1))
        limit 1
      ), ''), true)
    `,
    sqlClient`
      select set_config('app.membership_id', coalesce((
        select m.id::text from memberships m
        where m.user_id = ${userId} and m.status = 'active'
          and m.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
        limit 1
      ), ''), true)
    `,
    sqlClient`
      select
        m.id as membership_id,
        m.employee_id,
        t.id as tenant_id,
        coalesce(array_agg(distinct r.code) filter (where r.code is not null), '{}') as role_codes,
        coalesce(jsonb_agg(distinct jsonb_build_object('code', r.code, 'name', r.name)) filter (where r.code is not null), '[]'::jsonb) as role_details,
        coalesce(array_agg(distinct p.permission_key) filter (where p.permission_key is not null), '{}') as permission_keys,
        case when bool_or(lower(replace(r.code, '-', '_')) = any(${[...OWNER_ROLE_CODES]}::text[]))
          then (select coalesce(array_agg(ap.permission_key), '{}') from permissions ap where ap.status = 'active')
          else '{}'::text[] end as owner_permission_keys
      from memberships m
      join tenants t on t.id = m.tenant_id
      left join membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
        and mr.revoked_at is null and mr.valid_from <= now() and (mr.valid_to is null or mr.valid_to > now())
      left join roles r on r.id = mr.role_id and r.tenant_id = m.tenant_id and r.status = 'active'
      left join role_permissions rp on rp.role_id = r.id and rp.tenant_id = m.tenant_id
      left join permissions p on p.id = rp.permission_id and p.status = 'active'
      where m.id = nullif(current_setting('app.membership_id', true), '')::uuid
        and m.tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
      group by m.id, t.id
    `,
    sqlClient`
      select feature_key, enabled, config from tenant_features
      where tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid
    `,
  ])) as [unknown, MembershipRow[], unknown, unknown, Array<ContextRow & { owner_permission_keys: string[] | null }>, StoredRow[]];

  const memberships = membershipRows.map(toMembership);
  const requested = tenantId ? memberships.find((candidate) => candidate.tenantId === tenantId) : undefined;
  if (!requested && tenantId && options.strict) {
    throw new IdentityError("You are not a member of that organisation", 403, "not_a_member");
  }
  if (memberships.length === 0) throw new IdentityError("You are not a member of any active organisation", 403, "no_membership");
  if (!requested && memberships.length > 1) {
    throw new IdentityError("Choose the organisation to work in", 409, "tenant_selection_required");
  }
  // Safe: memberships is non-empty here and, without a valid selection, has exactly one entry.
  const membership = requested ?? memberships[0]!;

  const row = contextRows.find((candidate) => candidate.membership_id === membership.membershipId);
  const roleCodes = row?.role_codes ?? [];
  // Organisation owners hold every permission in their own organisation, including permissions
  // added to the catalogue after their role was created.
  const permissionKeys = [...new Set([...(row?.permission_keys ?? []), ...(row?.owner_permission_keys ?? [])])];
  if (row) primeEntitlementRows(membership.tenantId, featureRows);
  return {
    actorUserId: userId,
    viewedBy,
    membershipId: membership.membershipId,
    employeeId: row?.employee_id ?? membership.employeeId,
    tenantId: membership.tenantId,
    roles: roleCodes,
    roleDetails: row?.role_details ?? [],
    permissions: roleCodes.some(isFullAccessRole) ? FullAccessPermissions.from(permissionKeys) : permissionKeys,
  };
}
