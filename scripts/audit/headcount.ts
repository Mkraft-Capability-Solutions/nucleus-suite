/** Read-only: employees per company (total and by status). npx tsx scripts/audit/headcount.ts */
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  try {
    const rows = (await pool.query<{ name: string; total: number; detail: string }>(`select t.name, count(e.id)::int total,
        string_agg(distinct coalesce(e.status::text, 'unknown'), ', ') detail
        from tenants t left join employees e on e.tenant_id = t.id group by t.name order by t.name`)).rows;
    for (const r of rows) console.info(`${r.name.padEnd(45)} ${String(r.total).padStart(4)}  (${r.detail})`);
    console.info(`Total ${rows.reduce((a, r) => a + r.total, 0)}`);
  } finally { await pool.end(); }
}
void main().catch((e: unknown) => { console.error(e instanceof Error && !/postgres(ql)?:\/\//.test(e.message) ? e.message : "failed"); process.exitCode = 1; });
