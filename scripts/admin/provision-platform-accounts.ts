/**
 * Provisions the owner-defined platform accounts (docs/plans/V1.0/USER-INSTRUCTIONS.txt §9). Idempotent; no secret is
 * typed, passed as an argument, printed or written — every password is read from the environment at run time.
 *
 *   npx tsx scripts/admin/provision-platform-accounts.ts [--owner-email <address>] [--apply]
 *
 *   L0 platform_admin  hidden operator: password reset to S_DEFAULT_PASSWORD when active
 *   L1 platform_owner  hidden operator: password reset to S_DEFAULT_PASSWORD when active
 *                      (creating either needs an authenticator: scripts/admin/set-platform-admin.ts [--owner]).
 *                      Neither is an application user; any application-user platform_owner grant is revoked.
 *   L2 super_admin     FRESH_SUPERADMIN_EMAIL / FRESH_SUPERADMIN_PASSWORD; owns every company, Workspace Owner member
 *   L3 saas_admin      SAAS_ADMIN_EMAILS, password FRESH_SUPERADMIN_PASSWORD, every company
 *
 * Dry run by default (rolled back). Each change appends a platform.audit_events row (actor 'script').
 * Needs MIGRATION_DATABASE_URL (owner role).
 */
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";
import { hashPassword as hashOperatorPassword, normaliseEmail, PASSWORD_MIN_LENGTH } from "../../src/server/platform-control/crypto";
import { PLATFORM_ROLE, type PlatformRoleCode } from "../../src/server/platform-control/policy";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const apply = process.argv.slice(2).includes("--apply");

/** Owner directive 2026-12-08 (not secrets): the two SaaS admins. */
const SAAS_ADMIN_EMAILS = ["deb@nucleus.com", "dhanraj@nucleus.com"] as const;

function secret(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set.`);
  if (value.length < PASSWORD_MIN_LENGTH) throw new Error(`${name} must be at least ${PASSWORD_MIN_LENGTH} characters.`);
  return value;
}

async function audit(client: PoolClient, action: string, targetType: string, targetId: string, detail: Record<string, unknown>) {
  await client.query("insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail) values ('script', 'cli', $1, $2, $3, $4::jsonb)",
    [action, targetType, targetId, JSON.stringify(detail)]);
}

/** Creates the application user when missing, sets its credential and ends its sessions. Returns the user id. */
async function ensureUser(client: PoolClient, email: string, name: string, password: string): Promise<string> {
  const found = await client.query<{ id: string }>(`select id from "user" where lower(email) = $1`, [email]);
  const userId = found.rows[0]?.id ?? randomUUID();
  if (!found.rows[0]) await client.query(`insert into "user" (id, name, email, email_verified, status) values ($1, $2, $3, true, 'active')`, [userId, name, email]);
  else await client.query(`update "user" set status = 'active', updated_at = now() where id = $1`, [userId]);
  await client.query(`insert into account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3)
      on conflict (provider_id, account_id) do update set password = excluded.password, updated_at = now()`, [randomUUID(), userId, await hashPassword(password)]);
  await client.query("delete from session where user_id = $1", [userId]);
  return userId;
}

/** One active platform role per user (unique index): revokes any other active grant, then grants `role`. */
async function grant(client: PoolClient, userId: string, role: PlatformRoleCode): Promise<void> {
  await client.query("update platform.role_grants set revoked_at = now() where user_id = $1 and role_code <> $2 and revoked_at is null", [userId, role]);
  await client.query(`insert into platform.role_grants (user_id, role_code) values ($1, $2)
      on conflict (user_id, role_code) do update set granted_at = now(), revoked_at = null, revoked_by_operator_id = null
      where platform.role_grants.revoked_at is not null`, [userId, role]);
  await audit(client, "platform.role_grant", "user", userId, { roleCode: role });
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const sDefault = secret("S_DEFAULT_PASSWORD");
  const fresh = secret("FRESH_SUPERADMIN_PASSWORD");
  const superEmail = normaliseEmail(process.env.FRESH_SUPERADMIN_EMAIL ?? "");
  if (!superEmail) throw new Error("FRESH_SUPERADMIN_EMAIL is not set.");
  const pool = new Pool({ connectionString: url, max: 1 });
  pool.on("error", () => undefined);
  const client = await pool.connect();
  const report: string[] = [];
  try {
    await client.query("begin");
    // L0 and L1: hidden operators, looked up by role only; no email is known to this script.
    for (const role of ["platform_admin", "platform_owner"] as const) {
      const operator = await client.query<{ id: string }>("select id from platform.operators where role_code = $1 and status = 'active'", [role]);
      const id = operator.rows[0]?.id;
      if (!id) { report.push(`${role}: not created yet; run scripts/admin/set-platform-admin.ts${role === "platform_owner" ? " --owner" : ""} --password-env S_DEFAULT_PASSWORD`); continue; }
      await client.query("update platform.operators set password_hash = $2, updated_at = now() where id = $1", [id, await hashOperatorPassword(sDefault)]);
      await client.query("update platform.operator_sessions set revoked_at = now() where operator_id = $1 and revoked_at is null", [id]);
      await audit(client, "platform.operator_update", "operator", id, { passwordFromEnv: "S_DEFAULT_PASSWORD" });
      report.push(`${role}: password set`);
    }
    // The owner is an operator only: no application user may hold platform_owner.
    const revoked = await client.query("update platform.role_grants set revoked_at = now() where role_code = 'platform_owner' and revoked_at is null");
    if (revoked.rowCount) report.push(`platform_owner grants on application users revoked: ${revoked.rowCount}`);
    // L2: owns every company and is its Workspace Owner member.
    const superId = await ensureUser(client, superEmail, "Platform Superadmin", fresh);
    await grant(client, superId, PLATFORM_ROLE.superAdmin);
    const owned = await client.query(`insert into platform.tenant_ownership (tenant_id, owner_user_id, assigned_by_kind, assigned_by_ref)
        select t.id, $1, 'script', 'cli' from tenants t
        on conflict (tenant_id) do update set owner_user_id = excluded.owner_user_id, assigned_at = now(), assigned_by_kind = 'script', assigned_by_ref = 'cli'`, [superId]);
    await client.query(`insert into memberships (tenant_id, user_id, role, status)
        select t.id, $1, 'owner', 'active' from tenants t
         where not exists (select 1 from memberships m where m.tenant_id = t.id and m.user_id = $1)`, [superId]);
    report.push(`L2 super_admin ${superEmail}: ready, owns ${owned.rowCount ?? 0} companies`);
    // L3: every company (scope NULL).
    for (const email of SAAS_ADMIN_EMAILS) {
      const id = await ensureUser(client, email, email.split("@")[0]!.replace(/^./, (c) => c.toUpperCase()), fresh);
      await grant(client, id, PLATFORM_ROLE.saasAdmin);
      report.push(`L3 saas_admin ${email}: ready (every company)`);
    }
    await client.query(apply ? "commit" : "rollback");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
  report.forEach((line) => console.info(line));
  console.info(apply ? "Committed." : "Dry run: rolled back. Re-run with --apply to write.");
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "Provisioning failed.");
  process.exitCode = 1;
});
