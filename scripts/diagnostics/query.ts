/** Read-only SQL probe: runs one statement inside a READ ONLY transaction and prints rows as JSON lines. */
import { config } from "dotenv";
import { Pool } from "pg";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  const statement = process.argv[2];
  if (!url || !statement) throw new Error("Usage: MIGRATION_DATABASE_URL=… tsx query.ts '<select …>'");
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("begin transaction read only");
    const result = await client.query(statement);
    for (const row of result.rows) console.info(JSON.stringify(row));
    await client.query("rollback");
  } finally { client.release(); await pool.end(); }
}
main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
