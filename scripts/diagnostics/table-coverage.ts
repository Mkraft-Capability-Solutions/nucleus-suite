/**
 * Read-only coverage report: row count per public table, overall and per tenant.
 * Usage: npx tsx scripts/diagnostics/table-coverage.ts [--empty-only]
 * Reads MIGRATION_DATABASE_URL from the environment only.
 */
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 4 });
  try {
    const tenants = await pool.query<{ id: string; name: string }>("select id::text, name from tenants order by name");
    const tables = await pool.query<{ table_name: string; has_tenant: boolean }>(`
      select t.table_name,
             exists(select 1 from information_schema.columns c where c.table_schema='public' and c.table_name=t.table_name and c.column_name='tenant_id') as has_tenant
        from information_schema.tables t
       where t.table_schema='public' and t.table_type='BASE TABLE'
       order by t.table_name`);
    const emptyOnly = process.argv.includes("--empty-only");
    const header = ["table", "total", ...tenants.rows.map((t) => t.name.slice(0, 14))];
    console.info(header.join("\t"));
    for (const table of tables.rows) {
      const name = `"${table.table_name.replace(/"/g, '""')}"`;
      let line: string[];
      if (table.has_tenant) {
        const counts = await pool.query<{ tenant_id: string; n: number }>(`select tenant_id::text, count(*)::int n from ${name} group by tenant_id`);
        const byTenant = new Map(counts.rows.map((r) => [r.tenant_id, r.n]));
        const total = counts.rows.reduce((s, r) => s + r.n, 0);
        const perTenant = tenants.rows.map((t) => byTenant.get(t.id) ?? 0);
        if (emptyOnly && perTenant.every((n) => n > 0)) continue;
        line = [table.table_name, String(total), ...perTenant.map(String)];
      } else {
        const total = (await pool.query<{ n: number }>(`select count(*)::int n from ${name}`)).rows[0]?.n ?? 0;
        if (emptyOnly && total > 0) continue;
        line = [table.table_name, String(total), ...tenants.rows.map(() => "-")];
      }
      console.info(line.join("\t"));
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
