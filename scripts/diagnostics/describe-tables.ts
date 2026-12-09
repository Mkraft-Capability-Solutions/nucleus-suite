/** Read-only: prints columns, nullability, defaults and check/unique constraints for the given tables. */
import { config } from "dotenv";
import { Pool } from "pg";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    for (const table of process.argv.slice(2)) {
      const cols = await pool.query(`select column_name c, data_type t, is_nullable n, left(coalesce(column_default,''),30) d from information_schema.columns where table_schema='public' and table_name=$1 order by ordinal_position`, [table]);
      const cons = await pool.query(`select contype, pg_get_constraintdef(oid) def from pg_constraint where conrelid = ('public.'||quote_ident($1))::regclass and contype in ('c','u','f')`, [table]);
      console.info(`\n## ${table}: ` + cols.rows.map((r) => `${r.c}:${r.t.replace("timestamp with time zone","tstz").replace("character varying","varchar")}${r.n === "NO" ? "!" : ""}${r.d ? "=" : ""}`).join(" "));
      for (const c of cons.rows) console.info(`  ${c.contype} ${String(c.def).slice(0, 220)}`);
    }
  } finally { await pool.end(); }
}
main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
