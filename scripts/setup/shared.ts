/** Shared helpers for the setup CLIs: env loading, pools (read-only in dry runs), prompts and tenant transactions. */
import { createInterface } from "node:readline/promises";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";
import type { Db } from "../../src/server/demo-data/db";
import { confirmed, describeTarget, guardTarget, type Target } from "../../src/server/setup/pipeline";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

export const argv = process.argv.slice(2);
export const has = (name: string) => argv.includes(`--${name}`);
export const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };

export function migrationUrl(): string {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  return url;
}

/** Pool whose sessions are read-only when `readOnly` (every statement in a dry run is then guaranteed not to write). */
export function openPool(url: string, readOnly: boolean, max = 4): Pool {
  // Long seed runs: keep sockets alive and drop idle ones before Neon closes them; an idle client that the server
  // terminated is logged and replaced instead of crashing the process ("Connection terminated unexpectedly").
  const pool = new Pool({
    connectionString: url, max, connectionTimeoutMillis: 15_000, idleTimeoutMillis: 30_000, keepAlive: true,
    ...(readOnly ? { options: "-c default_transaction_read_only=on" } : {}),
  });
  pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  return pool;
}

export async function ask(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try { return await rl.question(question); } finally { rl.close(); }
}

/** Prints host / database only, refuses production without --i-know, and asks y/N unless --yes. */
export async function confirmTarget(url: string, action: string): Promise<Target> {
  const target = describeTarget(url, process.env);
  console.info(`Target database: host=${target.host} database=${target.database} environment=${target.environment}`);
  const guard = guardTarget(target, has("i-know"));
  if (guard.ok === false) throw new Error(guard.reason);
  if (has("yes")) return target;
  if (!process.stdin.isTTY) throw new Error("Not a terminal: pass --yes to confirm the target non-interactively.");
  if (!confirmed(await ask(`${action} on ${target.host}/${target.database}? [y/N] `))) throw new Error("Cancelled.");
  return target;
}

/** One transaction with tenant context set first; commits only when `commit`. */
export async function tenantTx<T>(pool: Pool, tenantId: string, commit: boolean, work: (db: Db) => Promise<T>): Promise<T> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query(commit ? "begin" : "begin read only");
    await client.query("select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)", [tenantId]);
    const value = await work(client);
    await client.query(commit ? "commit" : "rollback");
    return value;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export type TenantRow = { id: string; slug: string; name: string; legal_name: string | null; currency: string; timezone: string; country: string | null };
export async function loadTenants(pool: Pool): Promise<TenantRow[]> {
  return (await pool.query<TenantRow>(`select t.id::text, t.slug, t.name, t.legal_name, t.default_currency currency, t.timezone, c.iso_code country
    from tenants t left join countries c on c.id = t.default_country_id where t.status = 'active' order by t.slug`)).rows;
}

export function printTable(rows: ReadonlyArray<Record<string, string | number>>): void {
  if (!rows.length) return;
  const cols = Object.keys(rows[0]!);
  const width = cols.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c]).length)));
  const line = (cells: string[]) => cells.map((v, i) => v.padEnd(width[i]!)).join("  ");
  console.info(line(cols));
  for (const r of rows) console.info(line(cols.map((c) => String(r[c]))));
}

/** Strips driver notices from child output. */
export const noise = (l: string) => /SSL modes|libpq|pg-connection-string|trace-warnings|verify-full|^To prepare|^- If you want|^See https/.test(l);
