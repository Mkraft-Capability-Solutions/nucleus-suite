/**
 * Read-only fill audit of the whole database, per company: every table with tenant data and, in each, every column that
 * is entirely empty (all NULL) for that company, plus tables that hold no rows for it at all. This is the check that every
 * table and column is seeded before the pages are reviewed.
 *
 *   npx tsx scripts/audit/column-fill.ts [--tenant <slug>] [--json <path>]
 *
 * Exit code 1 when any table or column is empty for any company.
 */
import { config } from "dotenv";
import { writeFileSync } from "node:fs";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };

type Finding = { company: string; table: string; rows: number; emptyColumns: string[] };

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  const findings: Finding[] = [];
  try {
    const tenants = (await pool.query<{ id: string; slug: string }>("select id::text, slug from tenants where ($1::text is null or slug = $1) order by slug", [flag("tenant") ?? null])).rows;
    const tables = (await pool.query<{ table_name: string; cols: string[]; tenant_type: string }>(`
      select c.table_name, array_agg(c.column_name::text order by c.ordinal_position) as cols,
             max(case when c.column_name = 'tenant_id' then c.data_type end) as tenant_type
        from information_schema.columns c
        join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
       where c.table_schema = 'public' group by c.table_name
      having bool_or(c.column_name = 'tenant_id') order by 1`)).rows;
    for (const tenant of tenants) {
      for (const t of tables) {
        const id = t.tenant_type === "uuid" ? "$1::uuid" : "$1::text";
        const counts = t.cols.map((col, i) => `count("${col}")::int as c${i}`).join(", ");
        const row = (await pool.query<Record<string, number>>(`select count(*)::int as n, ${counts} from "${t.table_name}" where tenant_id = ${id}`, [tenant.id])).rows[0] ?? { n: 0 };
        const n = Number(row.n ?? 0);
        const empty = n === 0 ? [] : t.cols.filter((_, i) => Number(row[`c${i}`] ?? 0) === 0);
        if (n === 0 || empty.length) findings.push({ company: tenant.slug, table: t.table_name, rows: n, emptyColumns: empty });
      }
      const mine = findings.filter((f) => f.company === tenant.slug);
      console.info(`${tenant.slug}: ${tables.length} tables; ${mine.filter((f) => f.rows === 0).length} with no rows; ${mine.filter((f) => f.rows > 0).length} with empty columns (${mine.reduce((a, f) => a + f.emptyColumns.length, 0)} columns)`);
    }
  } finally { await pool.end(); }
  const out = flag("json");
  if (out) writeFileSync(out, `${JSON.stringify(findings, null, 2)}\n`);
  if (findings.length) process.exitCode = 1;
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The audit failed.");
  process.exitCode = 1;
});
