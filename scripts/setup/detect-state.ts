/**
 * Read-only: tells ./start.sh what the configured database needs. Prints exactly one word on stdout:
 *   empty        no tables yet: first-time setup (npm run db:fresh)
 *   pending      schema exists but migrations are pending (npm run db:migrate)
 *   drift        applied history does not match the journal (npm run db:doctor, then db:reconcile)
 *   ready        nothing to do: start the server
 *   unreachable  the database could not be reached (reason on stderr, never a connection string)
 * Uses MIGRATION_DATABASE_URL from .env.local in-process; nothing is written and no value is printed.
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { classifyApplied, offendingRows, trulyPending } from "../../src/server/setup/migration-state";
import { loadJournalFiles } from "../database/migration-files";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

async function main(): Promise<string> {
  const url = process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL;
  if (!url) return "unreachable";
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 15_000, options: "-c default_transaction_read_only=on" });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  try {
    const tables = Number((await pool.query("select count(*)::int n from information_schema.tables where table_schema in ('public','platform')")).rows[0].n);
    if (tables === 0) return "empty";
    const exists = (await pool.query("select to_regclass('drizzle.__drizzle_migrations') as r")).rows[0].r;
    if (!exists) return "pending";
    const rows = (await pool.query("select hash, created_at from drizzle.__drizzle_migrations")).rows as Array<{ hash: string; created_at: string }>;
    const ledgerExists = (await pool.query("select to_regclass('drizzle.migration_legacy_ledger') as r")).rows[0].r;
    const ledger = new Set<string>(ledgerExists ? (await pool.query("select hash from drizzle.migration_legacy_ledger")).rows.map((r: { hash: string }) => r.hash) : []);
    const files = loadJournalFiles();
    if (offendingRows(classifyApplied(rows, files, ledger)).length > 0) return "drift";
    return trulyPending(files, rows).length > 0 ? "pending" : "ready";
  } finally {
    await pool.end().catch(() => undefined);
  }
}

main().then((state) => process.stdout.write(`${state}\n`)).catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message.replace(/postgres(ql)?:\/\/\S+/gi, "[url]") : "unreachable"}\n`);
  process.stdout.write("unreachable\n");
});
