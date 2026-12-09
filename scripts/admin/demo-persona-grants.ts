/**
 * Grants the demo "view as" switch (migration 0078) to the demo login of every company, and to nobody else.
 * Owner directive 2026-12-08: demo@<company domain> may view the product as any member of its own company.
 *
 *   npx tsx scripts/admin/demo-persona-grants.ts [--apply]
 *
 * The demo login is demo@<login domain> from scripts/seed/company-domains.ts. Any other grant found is removed, so the
 * table always holds exactly the four demo memberships. Dry run by default (rolled back). Prints no email or id.
 * Needs MIGRATION_DATABASE_URL (owner role): app_runtime cannot write the grants table.
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { COMPANY_LOGIN_DOMAINS, COMPANY_STANDARD_LOGINS } from "../seed/company-domains";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const apply = process.argv.slice(2).includes("--apply");
const DEMO_LOCAL = COMPANY_STANDARD_LOGINS.find((login) => login.local === "demo")?.local;

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  if (!DEMO_LOCAL) throw new Error("No demo login is defined in scripts/seed/company-domains.ts.");
  const pool = new Pool({ connectionString: url, max: 1 });
  pool.on("error", () => undefined);
  const client = await pool.connect();
  const report: string[] = [];
  try {
    await client.query("begin");
    const keep: string[] = [];
    for (const [slug, domain] of Object.entries(COMPANY_LOGIN_DOMAINS)) {
      const found = await client.query<{ membership_id: string; tenant_id: string }>(
        `select m.id as membership_id, m.tenant_id from memberships m
           join tenants t on t.id = m.tenant_id and t.slug = $1
           join "user" u on u.id = m.user_id and lower(u.email) = $2
          where m.status = 'active'`,
        [slug, `${DEMO_LOCAL}@${domain}`],
      );
      const row = found.rows[0];
      if (!row) { report.push(`${slug}: demo login not found; no grant`); continue; }
      keep.push(row.membership_id);
      await client.query(
        `insert into app.persona_switch_grants (membership_id, tenant_id, granted_by) values ($1, $2, 'script')
         on conflict (membership_id) do nothing`,
        [row.membership_id, row.tenant_id],
      );
      report.push(`${slug}: demo login can view as any member`);
    }
    const removed = await client.query("delete from app.persona_switch_grants where not (membership_id = any($1::uuid[]))", [keep]);
    if (removed.rowCount) report.push(`other grants removed: ${removed.rowCount}`);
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
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "Demo grants failed.");
  process.exitCode = 1;
});
