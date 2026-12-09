/**
 * Applies every migration in db/migrations/meta/_journal.json whose content hash is not yet recorded
 * in drizzle.__drizzle_migrations (today: 0042_schema_parity, 0043_assistant_knowledge), in journal
 * order, each in its own transaction (a failure rolls that migration back and stops). Idempotent.
 *
 * Needed because scripts/migrate.ts refuses this Neon database: part of its history was applied from
 * an older migration numbering, so the strict journal check cannot pass there.
 *
 *   npx tsx scripts/03c_apply_parity_to_neon.ts            # list what would be applied
 *   npx tsx scripts/03c_apply_parity_to_neon.ts --apply    # apply
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const APPLY = process.argv.includes("--apply");

async function main() {
  const entries = JSON.parse(readFileSync("db/migrations/meta/_journal.json", "utf8")).entries as Array<{ when: number; tag: string }>;
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 });
  const client = await pool.connect();
  try {
    const applied = new Set((await client.query<{ hash: string }>("select hash from drizzle.__drizzle_migrations")).rows.map((r) => r.hash));
    const pending = entries
      .map((entry) => ({ entry, sql: readFileSync(`db/migrations/${entry.tag}.sql`, "utf8") }))
      .map((m) => ({ ...m, hash: createHash("sha256").update(m.sql).digest("hex") }))
      .filter((m) => !applied.has(m.hash))
      // Older files whose applied version differs (edited after applying) are never re-run here.
      .filter((m) => m.entry.tag >= "0042");
    if (pending.length === 0) { console.info("Nothing to apply."); return; }
    console.info(`Pending: ${pending.map((m) => m.entry.tag).join(", ")}`);
    if (!APPLY) { console.info("Pass --apply to apply them."); return; }
    for (const m of pending) {
      const notices: string[] = [];
      const onNotice = (notice: { message?: string }) => notices.push(notice.message ?? "");
      client.on("notice", onNotice);
      try {
        await client.query("begin");
        await client.query("set local lock_timeout = '15s'");
        for (const statement of m.sql.split("--> statement-breakpoint")) if (statement.trim()) await client.query(statement);
        await client.query("insert into drizzle.__drizzle_migrations (hash, created_at) values ($1, $2)", [m.hash, m.entry.when]);
        await client.query("commit");
        console.info(`Applied ${m.entry.tag}${notices.length ? ` (${notices.length} notices)` : ""}`);
        for (const notice of notices) console.info(`  ${notice}`);
      } catch (error) {
        await client.query("rollback");
        throw new Error(`${m.entry.tag} failed and was rolled back: ${(error as Error).message}`);
      } finally {
        client.off("notice", onNotice);
      }
    }
  } finally {
    client.release();
    await pool.end();
  }
}
main().catch((error: unknown) => { console.error((error as Error).message); process.exitCode = 1; });
