/**
 * Syncs UI configuration files (src/config/ui/<key>.json) into system_configuration_values, which the
 * workspace bundle serves in preference to the files. Only keys that already exist in the table are
 * updated, and only when the content differs. Pass keys to limit the sync; --dry-run reports without writing.
 *   npx tsx scripts/demo/sync-ui-config.ts navigation.catalog
 */
import { config } from "dotenv";
import { readFileSync, existsSync } from "node:fs";
import { Pool } from "pg";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const keys = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  try {
    const rows = (await pool.query<{ key: string; value: string }>(`select key, value::text as value from system_configuration_values ${keys.length ? "where key = any($1)" : ""}`, keys.length ? [keys] : [])).rows;
    let updated = 0;
    for (const row of rows) {
      const file = `src/config/ui/${row.key}.json`;
      if (!existsSync(file)) continue;
      const next = JSON.stringify(JSON.parse(readFileSync(file, "utf8")));
      let current: string;
      try { current = JSON.stringify(JSON.parse(row.value)); } catch { current = row.value; }
      if (current === next) continue;
      if (!dryRun) await pool.query(`update system_configuration_values set value = $2 where key = $1`, [row.key, next]);
      updated++;
      console.info(`${dryRun ? "would update" : "updated"} ${row.key}`);
    }
    console.info(`${updated} of ${rows.length} configuration keys updated.`);
  } finally {
    await pool.end();
  }
}
main().catch((error: unknown) => { console.error((error as Error).message); process.exitCode = 1; });
