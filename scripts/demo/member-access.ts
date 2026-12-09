/** Real authorization contexts for existing members, for seeders that must call the application services as a specific user. */
import type { Pool } from "pg";
import type { Access } from "../../src/server/platform/access";

type MemberRow = { tenant_id: string; membership_id: string; user_id: string; employee_id: string | null; role_codes: string[]; permission_keys: string[] };

/** The real authorization context of an active member, resolved the way the identity layer does (role grants; every permission for owner roles). */
export async function accessOf(pool: Pool, slug: string, email: string): Promise<Access | null> {
  const row = (await pool.query<MemberRow>(
    `select t.id::text tenant_id, m.id::text membership_id, m.user_id, m.employee_id::text employee_id,
            coalesce(array_agg(distinct r.code) filter (where r.code is not null), '{}') role_codes,
            coalesce(array_agg(distinct p.permission_key) filter (where p.permission_key is not null), '{}') permission_keys
       from tenants t join memberships m on m.tenant_id = t.id join "user" u on u.id = m.user_id
       left join membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id and mr.revoked_at is null and mr.valid_from <= now() and (mr.valid_to is null or mr.valid_to > now())
       left join roles r on r.id = mr.role_id and r.tenant_id = m.tenant_id and r.status = 'active'
       left join role_permissions rp on rp.role_id = r.id and rp.tenant_id = m.tenant_id
       left join permissions p on p.id = rp.permission_id and p.status = 'active'
      where t.slug = $1 and lower(u.email) = $2 and m.status = 'active' group by t.id, m.id`, [slug, email.toLowerCase()])).rows[0];
  if (!row) return null;
  const owner = row.role_codes.some((code) => code.toLowerCase().replace(/-/g, "_") === "owner");
  const permissions = owner ? (await pool.query<{ permission_key: string }>("select permission_key from permissions where status = 'active'")).rows.map((r) => r.permission_key) : row.permission_keys;
  return { tenantId: row.tenant_id, context: { actorUserId: row.user_id, membershipId: row.membership_id, tenantId: row.tenant_id, employeeId: row.employee_id, roles: row.role_codes, roleDetails: [], permissions } };
}

export async function userByLocalPart(pool: Pool, slug: string, local: string): Promise<string | null> {
  return (await pool.query<{ email: string }>(`select lower(u.email) email from tenants t join memberships m on m.tenant_id = t.id join "user" u on u.id = m.user_id
    where t.slug = $1 and m.status = 'active' and lower(u.email) like $2 order by u.email limit 1`, [slug, `${local}@%`])).rows[0]?.email ?? null;
}


/** Every active member of the company with their context (used to seed per-member rows through the services). */
export async function activeMemberEmails(pool: Pool, slug: string): Promise<string[]> {
  return (await pool.query<{ email: string }>(`select lower(u.email) email from tenants t join memberships m on m.tenant_id = t.id join "user" u on u.id = m.user_id
    where t.slug = $1 and m.status = 'active' order by u.email`, [slug])).rows.map((r) => r.email);
}

/** Permissions the payroll maker (create, calculate, finalize) and the checker (approve, post the journal) must hold. */
export const MAKER_PERMISSIONS = ["payroll.run"] as const;
export const CHECKER_PERMISSIONS = ["payroll.run", "payroll.accounting.write"] as const;

/**
 * The payroll maker and a distinct checker, chosen by what the members are allowed to do (not by mailbox name alone): the preferred
 * mailbox is tried first, then every other active member. A role template without payroll.run (for example finance-approver) never
 * qualifies, so the service calls cannot fail with "not permitted" half way through a run.
 */
export async function payrollActors(pool: Pool, slug: string, preferred: { maker: string; checker: string; fallbackMaker?: string }): Promise<{ maker: { email: string; access: Access } | null; checker: { email: string; access: Access } | null }> {
  const members = await activeMemberEmails(pool, slug);
  const order = (local: string) => [...members.filter((m) => m.split("@")[0] === local), ...members.filter((m) => m.split("@")[0] !== local)];
  const pick = async (emails: string[], needs: readonly string[], not: string | null) => {
    for (const email of emails) {
      if (email === not) continue;
      const access = await accessOf(pool, slug, email);
      if (access && needs.every((p) => access.context.permissions.includes(p))) return { email, access };
    }
    return null;
  };
  const maker = await pick(preferred.fallbackMaker ? [...order(preferred.maker), preferred.fallbackMaker] : order(preferred.maker), MAKER_PERMISSIONS, null);
  const checker = await pick(order(preferred.checker), CHECKER_PERMISSIONS, maker?.email ?? null);
  return { maker, checker };
}
