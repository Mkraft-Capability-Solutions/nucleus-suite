/**
 * Read-only: prints the columns (type, nullability, default) and check constraints of the named tables.
 *   npx tsx scripts/audit/table-shape.ts <table> [<table> ...]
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
    for (const table of process.argv.slice(2)) {
      const cols = await pool.query<{ column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
        "select column_name, data_type, is_nullable, column_default from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position", [table]);
      console.info(`# ${table}`);
      for (const c of cols.rows) console.info(`  ${c.column_name} ${c.data_type}${c.is_nullable === "NO" ? " NOT NULL" : ""}${c.column_default ? ` = ${c.column_default}` : ""}`);
      const checks = await pool.query<{ def: string }>("select pg_get_constraintdef(oid) def from pg_constraint where conrelid = $1::regclass and contype in ('c','f')", [table]);
      for (const k of checks.rows) console.info(`  ! ${k.def}`);
    }
  } finally { await pool.end(); }
}
void main().catch((e: unknown) => { console.error(e instanceof Error && !/postgres(ql)?:\/\//.test(e.message) ? e.message : "failed"); process.exitCode = 1; });
