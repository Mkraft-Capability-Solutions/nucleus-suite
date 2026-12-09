/**
 * Default workspace preference per active member, written through the preferences service (the same validation and RLS as the UI).
 * Idempotent: setPreference upserts. Only a neutral default is stored (all group entities); personal choices stay the member's.
 *
 *   npx tsx --conditions=react-server scripts/demo/seed-member-preferences.ts --tenant nucleus-hrms --apply
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { activeMemberEmails, accessOf } from "./member-access";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  const slug = flag("tenant");
  if (!url || !slug) throw new Error("MIGRATION_DATABASE_URL and --tenant are required.");
  if (!argv.includes("--apply")) { console.info("Dry run: pass --apply to write preferences."); return; }
  const pool = new Pool({ connectionString: url, max: 1 });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  try {
    const { setPreference } = await import("../../src/server/preferences/service");
    let written = 0;
    for (const email of await activeMemberEmails(pool, slug)) {
      const access = await accessOf(pool, slug, email);
      if (!access) continue;
      await setPreference(access, "active_entity", "ALL_GROUP_ENTITIES");
      written += 1;
    }
    console.info(`Member preferences: ${written} member(s)`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });
