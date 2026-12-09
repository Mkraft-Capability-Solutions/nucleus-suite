/**
 * Read-only: which companies (tenants) a user can switch to, i.e. their active memberships, versus every company in
 * the platform. Explains a company switcher that lists fewer companies than exist.
 *
 *   npx tsx scripts/audit/company-access.ts [--email <login email>]
 */
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const at = argv.indexOf("--email");
const email = at >= 0 ? argv[at + 1] : "superadmin@nucleus.com";

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  try {
    const tables = await pool.query("select table_name from information_schema.tables where table_schema = 'public' and table_name in ('users','tenant_memberships','memberships','user') order by 1");
    console.info("tables:", tables.rows.map((r) => r.table_name).join(", "));
    const cols = await pool.query("select table_name, string_agg(column_name, ',') as cols from information_schema.columns where table_name in ('tenant_memberships','memberships','tenants') group by 1");
    console.table(cols.rows);
    const rows = await pool.query(`select t.slug, t.name, t.status, count(m.id)::int as members,
        count(m.id) filter (where m.status = 'active' and u.email = $1)::int as this_user, max(m.role) filter (where u.email = $1) as role
        from tenants t left join memberships m on m.tenant_id = t.id left join "user" u on u.id::text = m.user_id::text
       group by 1, 2, 3 order by 1`, [email]);
    console.table(rows.rows);
    console.info("email checked:", email ? "provided" : "none");
  } finally { await pool.end(); }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The audit failed.");
  process.exitCode = 1;
});
