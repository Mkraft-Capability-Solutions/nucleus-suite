/**
 * Applies a display-label rename to the database copies of the UI configuration
 * (system_configuration_values, ui_translations), which take precedence over src/config/ui/*.json.
 *   npx tsx scripts/demo/rename-labels.ts
 */
import { config } from "dotenv";
import { Pool } from "pg";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const RENAMES: Array<[string, string]> = [["People Command Centre", "Command Centre"], ["People Command Center", "Command Centre"], ["PEOPLE COMMAND CENTRE", "COMMAND CENTRE"]];

async function main() {
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  try {
    for (const [from, to] of RENAMES) {
      const a = await pool.query(`update system_configuration_values set value = replace(value::text, $1, $2)${"" } where value::text like '%' || $1 || '%'`, [from, to]);
      const b = await pool.query(`update ui_translations set content = replace(content, $1, $2), updated_at = now() where content like '%' || $1 || '%'`, [from, to]);
      console.info(`"${from}" → "${to}": ${a.rowCount} configuration rows, ${b.rowCount} translations`);
    }
  } finally {
    await pool.end();
  }
}
main().catch((error: unknown) => { console.error((error as Error).message); process.exitCode = 1; });
