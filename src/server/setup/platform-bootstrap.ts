/**
 * Platform master companies, roles and users (owner decision 2026-11-29), created by the first-time setup and by
 * `npm run platform:bootstrap-users`. Idempotent and safe on an existing database:
 * - creates a company only when its slug is missing; never renames or deletes one;
 * - creates a user only when its email is missing; an existing user's password is never changed;
 * - adds a missing membership / role assignment; never removes one; never creates a second owner membership;
 * - reports (never deletes) owners of the master companies who are not in the expected list.
 * No password is stored here: the caller passes a hash of the password prompted at runtime, or null (no credential;
 * the user sets one through the password-reset flow). The workforce data is generated separately (`seed:company`).
 * Runs on an owner-role connection inside the caller's transaction (RLS context set by `prepare`).
 */
import { randomUUID } from "node:crypto";
import { MODULE_CATALOG } from "@/lib/entitlements/catalog";
import type { Db } from "@/server/demo-data/db";
import { ROLE_TEMPLATES } from "@/server/identity/role-templates";

export type BootstrapRoleCode = "owner" | "hr-admin" | "hr-manager" | "payroll-admin" | "finance-approver" | "manager" | "auditor" | "employee";
export type BootstrapUser = { local: string; name: string; roles: readonly BootstrapRoleCode[]; platformRole?: "super_admin" };
export type BootstrapCompany = { slug: string; name: string; domain: string; currency: string; timezone: string; users: readonly BootstrapUser[] };

const OWNER_ROLE = { code: "owner", name: "Workspace Owner" } as const;

const roleUsers = (prefix: string): BootstrapUser[] => [
  { local: `${prefix}hradmin`, name: "HR Admin", roles: ["hr-admin"] },
  { local: `${prefix}hrmanager`, name: "HR Manager", roles: ["hr-manager"] },
  { local: `${prefix}payroll`, name: "Payroll Admin", roles: ["payroll-admin"] },
  { local: `${prefix}finance`, name: "Finance Approver", roles: ["finance-approver"] },
  { local: `${prefix}manager`, name: "Manager", roles: ["manager"] },
  { local: `${prefix}auditor`, name: "Auditor", roles: ["auditor"] },
  { local: `${prefix}employee`, name: "Employee", roles: ["employee"] },
];

export const MASTER_COMPANIES: readonly BootstrapCompany[] = [
  {
    slug: "nucleus-hrms",
    name: "Nucleus HRMS Solution Pvt. Ltd.",
    domain: "nucleus.com",
    currency: "INR",
    timezone: "Asia/Kolkata",
    users: [{ local: "superadmin", name: "Platform Superadmin", roles: ["owner"], platformRole: "super_admin" }, ...roleUsers("")],
  },
  {
    slug: "nucleus-demo",
    name: "Nucleus Demo Pvt. Ltd.",
    domain: "demo.nucleus.com",
    currency: "INR",
    timezone: "Asia/Kolkata",
    users: [{ local: "demo-owner", name: "Demo Owner", roles: ["owner"] }, ...roleUsers("demo-")],
  },
];

export const emailOf = (company: BootstrapCompany, user: BootstrapUser) => `${user.local}@${company.domain}`.toLowerCase();

export type BootstrapReport = {
  companies: Array<{ slug: string; tenantId: string; created: boolean }>;
  users: Array<{ email: string; company: string; userCreated: boolean; membershipCreated: boolean; rolesAdded: string[]; platformRole: string | null }>;
  extraOwners: Array<{ company: string; email: string }>;
  warnings: string[];
};

export type BootstrapOptions = {
  /** better-auth hash of the runtime-prompted initial password, used only for users created by this run; null = no credential. */
  passwordHash: string | null;
  /** True when this email is the break-glass operator's (no shadow application account may be created). */
  isReservedEmail: (email: string) => boolean;
  companies?: readonly BootstrapCompany[];
};

async function q<T>(db: Db, text: string, values: unknown[] = []): Promise<T[]> {
  return (await db.query<T>(text, values)).rows;
}

/** RLS context for the owner-role session (transaction-local). */
export async function prepare(db: Db): Promise<void> {
  await db.query("select set_config('app.platform_admin', 'true', true)");
}

async function ensureCompany(db: Db, company: BootstrapCompany): Promise<{ tenantId: string; created: boolean }> {
  const [found] = await q<{ id: string }>(db, "select id::text from tenants where slug = $1", [company.slug]);
  if (found) return { tenantId: found.id, created: false };
  const tenantId = randomUUID();
  await db.query("insert into tenants (id, name, slug, legal_name, default_currency, timezone, status) values ($1, $2, $3, $2, $4, $5, 'active')", [tenantId, company.name, company.slug, company.currency, company.timezone]);
  await db.query("insert into tenant_settings (tenant_id, locale, timezone, currency) values ($1, 'en-IN', $2, $3) on conflict (tenant_id) do nothing", [tenantId, company.timezone, company.currency]);
  return { tenantId, created: true };
}

/** System roles of one company: owner (every permission) and every template, permissions re-applied from the templates. */
async function ensureRoles(db: Db, tenantId: string): Promise<Map<string, string>> {
  await db.query("insert into roles (tenant_id, code, name, system_managed) values ($1, $2, $3, true) on conflict (tenant_id, code) do nothing", [tenantId, OWNER_ROLE.code, OWNER_ROLE.name]);
  for (const template of ROLE_TEMPLATES) {
    await db.query("insert into roles (tenant_id, code, name, system_managed) values ($1, $2, $3, true) on conflict (tenant_id, code) do nothing", [tenantId, template.code, template.name]);
  }
  const roles = await q<{ id: string; code: string; system_managed: boolean }>(db, "select id::text, code, system_managed from roles where tenant_id = $1 and status = 'active'", [tenantId]);
  const byCode = new Map(roles.map((role) => [role.code, role.id]));
  const ownerId = byCode.get(OWNER_ROLE.code);
  if (ownerId) {
    await db.query("insert into role_permissions (tenant_id, role_id, permission_id) select $1, $2, id from permissions where status = 'active' on conflict (tenant_id, role_id, permission_id) do nothing", [tenantId, ownerId]);
  }
  for (const template of ROLE_TEMPLATES) {
    const roleId = byCode.get(template.code);
    if (!roleId || !roles.find((role) => role.id === roleId)?.system_managed) continue;
    await db.query("delete from role_permissions where tenant_id = $1 and role_id = $2", [tenantId, roleId]);
    await db.query(
      `insert into role_permissions (tenant_id, role_id, permission_id)
       select $1, $2, id from permissions where status = 'active' and permission_key like any($3::text[]) and not (permission_key like any($4::text[]))
       on conflict (tenant_id, role_id, permission_id) do nothing`,
      [tenantId, roleId, [...template.include], [...template.exclude]],
    );
  }
  return byCode;
}

async function ensureModules(db: Db, tenantId: string): Promise<void> {
  for (const mod of MODULE_CATALOG) {
    await db.query("insert into tenant_features (tenant_id, feature_key, enabled, config) values ($1, $2, $3, '{}'::jsonb) on conflict (tenant_id, feature_key) do nothing", [tenantId, mod.key, mod.tier !== "addon"]);
  }
}

export async function bootstrapPlatformUsers(db: Db, options: BootstrapOptions): Promise<BootstrapReport> {
  const report: BootstrapReport = { companies: [], users: [], extraOwners: [], warnings: [] };
  await prepare(db);
  let superAdminUserId: string | null = null;
  const companyIds: string[] = [];

  for (const company of options.companies ?? MASTER_COMPANIES) {
    const { tenantId, created } = await ensureCompany(db, company);
    report.companies.push({ slug: company.slug, tenantId, created });
    companyIds.push(tenantId);
    const roleIds = await ensureRoles(db, tenantId);
    await ensureModules(db, tenantId);

    for (const user of company.users) {
      const email = emailOf(company, user);
      if (options.isReservedEmail(email)) {
        report.warnings.push(`${email}: reserved address, skipped`);
        continue;
      }
      const [existing] = await q<{ id: string }>(db, `select id from "user" where lower(email) = $1`, [email]);
      const userId = existing?.id ?? randomUUID();
      if (!existing) {
        await db.query(`insert into "user" (id, name, email, email_verified, status) values ($1, $2, $3, true, 'active')`, [userId, user.name, email]);
        if (options.passwordHash) {
          await db.query("insert into account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3) on conflict (provider_id, account_id) do nothing", [randomUUID(), userId, options.passwordHash]);
        }
      }
      const isOwner = user.roles.includes("owner");
      let [membership] = await q<{ id: string }>(db, "select id::text from memberships where tenant_id = $1 and user_id = $2 limit 1", [tenantId, userId]);
      const membershipCreated = !membership;
      if (!membership) {
        const id = randomUUID();
        await db.query("insert into memberships (id, tenant_id, user_id, role, status) values ($1, $2, $3, $4, 'active')", [id, tenantId, userId, isOwner ? "owner" : "employee"]);
        membership = { id };
      }
      const rolesAdded: string[] = [];
      for (const code of user.roles) {
        const roleId = roleIds.get(code);
        if (!roleId) { report.warnings.push(`${company.slug}: role ${code} missing`); continue; }
        const added = await db.query(
          `insert into membership_roles (tenant_id, membership_id, role_id) select $1, $2, $3
           where not exists (select 1 from membership_roles where tenant_id = $1 and membership_id = $2 and role_id = $3 and revoked_at is null)`,
          [tenantId, membership.id, roleId],
        );
        if (added.rowCount) rolesAdded.push(code);
      }
      let platformRole: string | null = null;
      if (user.platformRole) {
        const [held] = await q<{ role_code: string }>(db, "select role_code from platform.role_grants where user_id = $1 and revoked_at is null", [userId]);
        if (held && held.role_code !== user.platformRole) {
          report.warnings.push(`${email}: already holds ${held.role_code}; ${user.platformRole} not granted`);
          platformRole = held.role_code;
        } else {
          if (!held) {
            await db.query(
              `insert into platform.role_grants (user_id, role_code) values ($1, $2)
               on conflict (user_id, role_code) do update set granted_at = now(), revoked_at = null, revoked_by_operator_id = null, revoked_by_user_id = null
               where platform.role_grants.revoked_at is not null`,
              [userId, user.platformRole],
            );
            await db.query("insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail) values ('script', 'platform-bootstrap', 'platform.super_admin_grant', 'user', $1, $2::jsonb)", [userId, JSON.stringify({ roleCode: user.platformRole })]);
          }
          platformRole = user.platformRole;
          if (user.platformRole === "super_admin") superAdminUserId = userId;
        }
      }
      report.users.push({ email, company: company.slug, userCreated: !existing, membershipCreated, rolesAdded, platformRole });
    }

    // Owners not in the expected list: reported, never removed.
    const expectedOwners = company.users.filter((user) => user.roles.includes("owner")).map((user) => emailOf(company, user));
    const owners = await q<{ email: string }>(db, `
      select distinct lower(u.email) as email from memberships m join "user" u on u.id = m.user_id
      left join membership_roles mr on mr.tenant_id = m.tenant_id and mr.membership_id = m.id and mr.revoked_at is null
      left join roles r on r.id = mr.role_id and r.tenant_id = m.tenant_id
      where m.tenant_id = $1 and m.status = 'active' and (m.role = 'owner' or r.code = 'owner')`, [tenantId]);
    for (const owner of owners) if (!expectedOwners.includes(owner.email)) report.extraOwners.push({ company: company.slug, email: owner.email });
  }

  // The master super admin operates both master companies (an unassigned company stays with the platform owner).
  if (superAdminUserId) {
    for (const tenantId of companyIds) {
      const changed = await db.query(
        `insert into platform.tenant_ownership (tenant_id, owner_user_id, assigned_by_kind, assigned_by_ref) values ($1, $2, 'script', 'platform-bootstrap')
         on conflict (tenant_id) do update set owner_user_id = excluded.owner_user_id, assigned_at = now(), assigned_by_kind = 'script', assigned_by_ref = 'platform-bootstrap'
         where platform.tenant_ownership.owner_user_id is null`,
        [tenantId, superAdminUserId],
      );
      if (changed.rowCount) {
        await db.query("insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail) values ('script', 'platform-bootstrap', 'platform.tenant_owner_assign', 'tenant', $1, $2::jsonb)", [tenantId, JSON.stringify({ tenantId, ownerUserId: superAdminUserId })]);
      }
    }
  }
  return report;
}
