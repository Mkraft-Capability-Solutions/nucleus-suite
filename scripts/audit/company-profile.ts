/**
 * Read-only: each company's names (tenant, legal entities), branding keys, sector-like attributes and headcount,
 * to plan a rename without touching anything.
 *
 *   npx tsx scripts/audit/company-profile.ts
 */
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  try {
    console.table((await pool.query(`select t.slug, t.name, t.legal_name, t.timezone, t.default_currency,
        (select count(*)::int from employees e where e.tenant_id = t.id) as employees,
        (select string_agg(distinct coalesce(le.attributes->>'name', le.attributes->>'legalName', le.attributes->>'legal_name', '?'), ' | ') from legal_entities le where le.tenant_id = t.id) as legal_entities,
        (select string_agg(k, ',') from jsonb_object_keys(coalesce(t.branding, '{}'::jsonb)) k) as branding_keys
        from tenants t order by 1`)).rows);
    const cols = await pool.query(`select string_agg(column_name, ',') as c from information_schema.columns where table_name = 'legal_entities'`);
    console.info("legal_entities columns:", cols.rows[0]?.c);
    console.table((await pool.query(`select t.slug, d.attributes->>'name' as department, count(*)::int as n
        from departments d join tenants t on t.id = d.tenant_id group by 1, 2 order by 1, 3 desc`)).rows.slice(0, 60));
  } finally { await pool.end(); }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The audit failed.");
  process.exitCode = 1;
});
