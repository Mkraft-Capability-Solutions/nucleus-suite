/**
 * Owner directive 2026-12-08: each company signs in on its own domain; @nucleus.com is kept only for the platform users
 * (super admin, SaaS admins). Every company also gets admin@ (Workspace Owner) and demo@ (HR Manager), password
 * N_DEFAULT_PASSWORD (read at run time, never printed). Idempotent.
 *
 *   npx tsx scripts/admin/company-login-domains.ts            dry run (rolled back)
 *   npx tsx scripts/admin/company-login-domains.ts --apply
 *
 * Moves, per company: application user emails (users whose memberships are all in that company and who hold no
 * platform role), employees.work_email and invitations.email, keeping the part before '@'.
 */
import { randomUUID } from "node:crypto";
import { hashPassword } from "better-auth/crypto";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";
import { COMPANY_LOGIN_DOMAINS, COMPANY_STANDARD_LOGINS } from "../seed/company-domains";
import { PASSWORD_MIN_LENGTH } from "../../src/server/platform-control/crypto";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const apply = process.argv.includes("--apply");
const swap = (column: string) => `split_part(${column}, '@', 1) || '@' || $2`;

async function ensureLogin(client: PoolClient, tenantId: string, email: string, name: string, role: string, passwordHash: string): Promise<boolean> {
  const found = await client.query<{ id: string }>(`select id from "user" where lower(email) = $1`, [email]);
  const userId = found.rows[0]?.id ?? randomUUID();
  if (!found.rows[0]) {
    await client.query(`insert into "user" (id, name, email, email_verified, status) values ($1, $2, $3, true, 'active')`, [userId, name, email]);
    await client.query(`insert into account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3) on conflict (provider_id, account_id) do nothing`, [randomUUID(), userId, passwordHash]);
  }
  const membership = await client.query<{ id: string }>(`insert into memberships (id, tenant_id, user_id, role, status) values ($1, $2, $3, $4, 'active')
      on conflict do nothing returning id`, [randomUUID(), tenantId, userId, role]);
  const membershipId = membership.rows[0]?.id
    ?? (await client.query<{ id: string }>("select id from memberships where tenant_id = $1 and user_id = $2", [tenantId, userId])).rows[0]?.id;
  if (!membershipId) throw new Error(`No membership for ${email}.`);
  await client.query("update memberships set role = $2, status = 'active', updated_at = now() where id = $1", [membershipId, role]);
  await client.query(`insert into membership_roles (tenant_id, membership_id, role_id) select $1, $2, r.id from roles r where r.tenant_id = $1 and r.code = $3
      and not exists (select 1 from membership_roles x where x.membership_id = $2 and x.role_id = r.id and x.revoked_at is null) on conflict do nothing`, [tenantId, membershipId, role]);
  return !found.rows[0];
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const password = process.env.N_DEFAULT_PASSWORD ?? "";
  if (password.length < PASSWORD_MIN_LENGTH) throw new Error(`N_DEFAULT_PASSWORD must be set and at least ${PASSWORD_MIN_LENGTH} characters.`);
  const passwordHash = await hashPassword(password);
  const pool = new Pool({ connectionString: url, max: 1 });
  pool.on("error", () => undefined);
  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const [slug, domain] of Object.entries(COMPANY_LOGIN_DOMAINS)) {
      const tenant = await client.query<{ id: string; name: string }>("select id, name from tenants where slug = $1", [slug]);
      const t = tenant.rows[0];
      if (!t) { console.info(`${slug}: company not found, skipped`); continue; }
      await client.query("select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)", [t.id]);
      const users = await client.query(`update "user" u set email = ${swap("u.email")}, updated_at = now()
          where split_part(u.email, '@', 2) <> $2
            and exists (select 1 from memberships m where m.user_id = u.id and m.tenant_id = $1)
            and not exists (select 1 from memberships m where m.user_id = u.id and m.tenant_id <> $1)
            and not exists (select 1 from platform.role_grants g where g.user_id = u.id and g.revoked_at is null)`, [t.id, domain]);
      const employees = await client.query(`update employees set work_email = ${swap("work_email")} where tenant_id = $1 and work_email like '%@%' and split_part(work_email, '@', 2) <> $2`, [t.id, domain]);
      const invites = await client.query(`update invitations set email = ${swap("email")} where tenant_id = $1 and email like '%@%' and split_part(email, '@', 2) <> $2`, [t.id, domain]);
      let created = 0;
      for (const login of COMPANY_STANDARD_LOGINS) {
        if (await ensureLogin(client, t.id, `${login.local}@${domain}`, `${login.label} - ${t.name}`, login.role, passwordHash)) created++;
      }
      console.info(`${slug} -> @${domain}: users ${users.rowCount ?? 0}, employee emails ${employees.rowCount ?? 0}, invitations ${invites.rowCount ?? 0}, new admin/demo logins ${created}`);
    }
    await client.query(apply ? "commit" : "rollback");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
  console.info(apply ? "Committed." : "Dry run: rolled back. Re-run with --apply to write.");
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "Failed.");
  process.exitCode = 1;
});
