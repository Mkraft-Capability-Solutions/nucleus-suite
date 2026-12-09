/**
 * Read-only: tables and triggers that reference / guard the given tables (why a delete is blocked).
 *
 *   npx tsx scripts/audit/fk-referrers.ts employees people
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
    const names = process.argv.slice(2);
    console.table((await pool.query(`select confrelid::regclass::text as target, conrelid::regclass::text as referrer, confdeltype as on_delete,
        exists (select 1 from information_schema.columns c where c.table_name = conrelid::regclass::text and c.column_name = 'tenant_id') as tenant_scoped
        from pg_constraint where contype = 'f' and confrelid::regclass::text = any($1) and confdeltype in ('a','r') order by 1, 2`, [names])).rows);
    console.table((await pool.query(`select event_object_table as tbl, trigger_name, action_timing, event_manipulation from information_schema.triggers
        where event_object_table = any($1) and event_manipulation = 'DELETE'`, [names])).rows);
  } finally { await pool.end(); }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The audit failed.");
  process.exitCode = 1;
});
