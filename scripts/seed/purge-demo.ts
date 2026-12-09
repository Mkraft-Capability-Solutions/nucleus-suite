/**
 * Removes demo companies (marked tenant_settings.settings.demo = true) before production UAT.
 *
 *   npm run seed:purge-demo                       dry run: lists the companies, demo-only users and row counts it would remove
 *   npm run seed:purge-demo -- --apply            removes them
 *   npm run seed:purge-demo -- --tenant <slug>    limit to one company (it must be a demo company)
 *
 * Never touches: companies without the demo marker (the platform's own company included), platform users (superadmin, the owner
 * account, break-glass operator, anyone with a membership in a non-demo company), global reference tables (no tenant_id) and
 * audit / immutable tables: where an immutability trigger refuses a delete the table is reported with the database message, the
 * trigger is never disabled. Deletes run per table in a savepoint and are retried in dependency order until no more rows go.
 */
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";
import { describeFresh } from "../../src/server/setup/fresh-database";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const has = (n: string) => argv.includes(`--${n}`);
const PROTECTED_LOCAL_PARTS = new Set(["superadmin"]);
/** Audit and event tables are append-only by design: reported, not purged, unless the database itself allows the delete. */
const MAX_PASSES = 25;

type Demo = { id: string; slug: string; name: string };

async function tenantTables(db: PoolClient): Promise<string[]> {
  return (await db.query<{ t: string }>(`select c.table_name t from information_schema.columns c join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name
    where c.table_schema = 'public' and c.column_name = 'tenant_id' and x.table_type = 'BASE TABLE' and c.table_name <> 'tenants' order by 1`)).rows.map((r) => r.t);
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const target = describeFresh(url);
  const apply = has("apply");
  console.info(`Target database: host=${target.host} database=${target.database}; mode ${apply ? "APPLY (deletes)" : "dry run (nothing is deleted)"}`);
  const pool = new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 15_000, ...(apply ? {} : { options: "-c default_transaction_read_only=on" }) });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  pool.on("error", () => undefined);
  const only = flag("tenant");
  try {
    const demos = (await pool.query<Demo>(`select t.id::text, t.slug, t.name from tenants t join tenant_settings s on s.tenant_id = t.id where coalesce(s.settings->>'demo', 'false') = 'true' ${only ? "and t.slug = $1" : ""} order by t.slug`, only ? [only] : [])).rows;
    if (only && !demos.length) throw new Error(`${only} is not a demo company (settings.demo is not true): refusing.`);
    console.info(`Demo companies: ${demos.length ? demos.map((d) => `${d.slug} (${d.name})`).join(", ") : "none"}`);
    if (!demos.length) return;
    const ids = demos.map((d) => d.id);
    // Users that exist only for these companies.
    const users = (await pool.query<{ id: string; email: string }>(`select u.id, lower(u.email) email from "user" u
      where exists (select 1 from memberships m where m.user_id = u.id and m.tenant_id = any($1::uuid[]))
        and not exists (select 1 from memberships m where m.user_id = u.id and m.tenant_id <> all($1::uuid[]))
      order by 2`, [ids])).rows.filter((u) => !PROTECTED_LOCAL_PARTS.has(u.email.split("@")[0]!));
    const kept = (await pool.query<{ email: string }>(`select distinct lower(u.email) email from "user" u join memberships m on m.user_id = u.id where m.tenant_id = any($1::uuid[]) and not (u.id = any($2::text[]))`, [ids, users.map((u) => u.id)])).rows;
    console.info(`Demo-only users to remove: ${users.length}${users.length ? ` (${users.map((u) => u.email).join(", ")})` : ""}`);
    console.info(`Members kept (platform or shared users): ${kept.map((k) => k.email).join(", ") || "none"}`);
    const client = await pool.connect();
    try {
      const tables = await tenantTables(client);
      const report: Array<{ slug: string; table: string; rows: number }> = [];
      for (const d of demos) {
        await client.query("begin");
        await client.query("select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)", [d.id]);
        for (let i = 0; i < tables.length; i += 40) {
          const part = tables.slice(i, i + 40);
          const r = await client.query<{ t: string; n: number }>(part.map((n) => `select '${n}' t, count(*)::int n from "${n}" where tenant_id::text = $1`).join(" union all "), [d.id]);
          for (const row of r.rows) if (row.n) report.push({ slug: d.slug, table: row.t, rows: row.n });
        }
        await client.query("rollback");
        const sum = report.filter((r) => r.slug === d.slug).reduce((n, r) => n + r.rows, 0);
        console.info(`\n${d.slug}: ${sum} rows in ${report.filter((r) => r.slug === d.slug).length} tables`);
        console.info(report.filter((r) => r.slug === d.slug).sort((a, b) => b.rows - a.rows).slice(0, 25).map((r) => `${r.table}=${r.rows}`).join(" "));
      }
      if (!apply) { console.info("\nDry run only. Nothing was deleted. Re-run with --apply to remove the above."); return; }
      const blocked = new Map<string, string>();
      for (const d of demos) {
        await client.query("begin");
        await client.query("select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)", [d.id]);
        let pending = report.filter((r) => r.slug === d.slug).map((r) => r.table);
        for (let pass = 0; pass < MAX_PASSES && pending.length; pass += 1) {
          const next: string[] = [];
          let progress = false;
          for (const table of pending) {
            await client.query("savepoint s");
            try { await client.query(`delete from "${table}" where tenant_id::text = $1`, [d.id]); await client.query("release savepoint s"); progress = true; }
            catch (e) { await client.query("rollback to savepoint s"); blocked.set(`${d.slug}.${table}`, String((e as Error).message).slice(0, 120)); next.push(table); }
          }
          pending = next;
          if (!progress) break;
        }
        const remaining = pending;
        if (!remaining.length) {
          await client.query("savepoint t");
          try { await client.query(`delete from tenants where id = $1::uuid`, [d.id]); await client.query("release savepoint t"); console.info(`${d.slug}: company removed`); }
          catch (e) { await client.query("rollback to savepoint t"); console.info(`${d.slug}: tenant row kept (${String((e as Error).message).slice(0, 120)})`); }
        }
        await client.query("commit");
        for (const t of remaining) console.info(`  NOT REMOVED ${d.slug}.${t}: ${blocked.get(`${d.slug}.${t}`)}`);
      }
      for (const u of users) {
        const left = (await client.query(`select 1 from memberships where user_id = $1`, [u.id])).rowCount;
        if (left) { console.info(`  user ${u.email} kept (memberships remain)`); continue; }
        await client.query("begin");
        await client.query(`delete from session where user_id = $1`, [u.id]);
        await client.query(`delete from account where user_id = $1`, [u.id]);
        try { await client.query("savepoint u"); await client.query(`delete from "user" where id = $1`, [u.id]); await client.query("release savepoint u"); console.info(`  user ${u.email} removed`); }
        catch (e) { await client.query("rollback to savepoint u"); console.info(`  user ${u.email} kept (${String((e as Error).message).slice(0, 100)})`); }
        await client.query("commit");
      }
    } finally { client.release(); }
  } finally { await pool.end(); }
}

main().catch((e: unknown) => { console.error((e instanceof Error ? e.message : String(e)).replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>")); process.exit(1); });
