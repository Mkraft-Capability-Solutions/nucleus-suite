/**
 * One-command platform setup, idempotent and in order:
 *   1 confirm target (host/database only; y/N; production refused without --i-know)
 *   2 pending migrations (npm run db:migrate: the standard Drizzle migrator, including other teams' migrations)
 *   3 UI config files -> system_configuration_values (changed keys only)
 *   4 master data for every company without a legal entity (+ missing global reference rows)
 *   5 demo workforce for blank companies (demo-data engine: core, operational, gaps)
 *   6 per-domain fillers for tables still empty (seed-fill-gaps + derived fillers)
 *   7 dashboard read models (dash_refresh_dirty) when installed
 *   8 coverage report: tables still empty, with the reason
 *
 *   npm run platform:setup -- --dry-run          # read-only: every DB session is read-only; prints what would run
 *   npm run platform:setup                       # asks y/N, then runs
 *   flags: --yes (no prompt) --i-know (allow production) --skip-demo --skip-master
 * Never deletes data. Reads MIGRATION_DATABASE_URL from the environment only.
 */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import type { Pool } from "pg";
import { loadJournalFiles } from "../database/migration-files";
import { classifyApplied, legacyCandidates, offendingRows, trulyPending } from "../../src/server/setup/migration-state";
import { applyMasterPlan, tenantNeedsMaster } from "../../src/server/master-data/apply";
import { buildMasterPlan } from "../../src/server/master-data/plan";
import { defaultProfile } from "../../src/server/master-data/profile";
import { fillEmptyTables } from "../../src/server/setup/fill-empty";
import { type JournalEntry, journalDrift, planSetup } from "../../src/server/setup/pipeline";
import { classifyTable, EMPTY_REASON_TEXT, emptyReason, fillTargets, type TableCoverage } from "../../src/server/setup/table-catalog";
import { confirmTarget, has, loadTenants, migrationUrl, noise, openPool, printTable, type TenantRow, tenantTx } from "./shared";

const DRY = has("dry-run");
const CHILD_TIMEOUT_MS = 30 * 60_000;
const COVERAGE_CONCURRENCY = 8;
const DEMO_MODULES = "core,operational,gaps";

function run(label: string, command: string, args: string[]): void {
  console.info(`\n[setup] ${label}: ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { encoding: "utf8", env: process.env, timeout: CHILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  const lines = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.split("\n").filter((l) => l.trim() && !noise(l));
  for (const line of lines.slice(-25)) console.info(`  ${line}`);
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status ?? "timeout"}).`);
}

let legacyRows = 0;
let outOfOrder = false;
async function pending(pool: Pool): Promise<JournalEntry[]> {
  const journal = (JSON.parse(readFileSync("db/migrations/meta/_journal.json", "utf8")) as { entries: JournalEntry[] }).entries;
  const drift = journalDrift(readdirSync("db/migrations").filter((f) => f.endsWith(".sql")), journal);
  if (drift.unjournaled.length || drift.missingFiles.length) {
    throw new Error(`Migration journal drift: SQL files without a journal entry [${drift.unjournaled.join(", ")}]; journal entries without a file [${drift.missingFiles.join(", ")}]. db:migrate would skip them; fix db/migrations/meta/_journal.json first.`);
  }
  const exists = (await pool.query<{ r: string | null }>("select to_regclass('drizzle.__drizzle_migrations')::text r")).rows[0]?.r;
  const rows = exists ? (await pool.query<{ id: number; hash: string; created_at: string }>("select id, hash, created_at from drizzle.__drizzle_migrations")).rows : [];
  const ledgerExists = (await pool.query<{ r: string | null }>("select to_regclass('drizzle.migration_legacy_ledger')::text r")).rows[0]?.r;
  const ledger = new Set(ledgerExists ? (await pool.query<{ hash: string }>("select hash from drizzle.migration_legacy_ledger")).rows.map((r) => r.hash) : []);
  const files = loadJournalFiles();
  const classes = classifyApplied(rows, files, ledger);
  legacyRows = legacyCandidates(classes).length;
  const changed = offendingRows(classes).filter((c) => c.kind === "hash-changed");
  if (changed.length) throw new Error(`Applied migration SQL was edited (${changed.map((c) => ("tag" in c ? c.tag : "?")).join(", ")}). Run npm run db:doctor.`);
  if (legacyRows) console.info(`[setup] ledger mismatch: ${legacyRows} applied row(s) unknown to the journal; db:migrate would fail. Using npm run db:reconcile (see npm run db:doctor).`);
  const byHash = new Set(trulyPending(files, rows).map((f) => f.tag));
  const latest = rows.reduce((max, r) => Math.max(max, Number(r.created_at)), Number.NEGATIVE_INFINITY);
  const list = journal.filter((e) => byHash.has(e.tag));
  outOfOrder = list.some((e) => e.when <= latest);
  if (outOfOrder) console.info("[setup] note: a pending migration is older than the latest applied one; Drizzle would skip it, db:reconcile applies it.");
  return list;
}

async function coverage(pool: Pool, tenants: TenantRow[]): Promise<TableCoverage[]> {
  const tables = (await pool.query<{ table_name: string; has_tenant: boolean }>(`select t.table_name,
      exists(select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'tenant_id') has_tenant
      from information_schema.tables t where t.table_schema = 'public' and t.table_type = 'BASE TABLE' order by 1`)).rows;
  const out: TableCoverage[] = [];
  const queue = [...tables];
  const worker = async () => {
    for (let table = queue.shift(); table; table = queue.shift()) {
      const name = `"${table.table_name.replace(/"/g, '""')}"`;
      if (table.has_tenant) {
        const counts = (await pool.query<{ tenant_id: string; n: number }>(`select tenant_id::text, count(*)::int n from ${name} group by 1`)).rows;
        const seen = new Set(counts.map((c) => c.tenant_id));
        out.push({ table: table.table_name, hasTenant: true, total: counts.reduce((s, c) => s + c.n, 0), emptyTenants: tenants.filter((t) => !seen.has(t.id)).map((t) => t.slug) });
      } else {
        const total = (await pool.query<{ n: number }>(`select count(*)::int n from ${name}`)).rows[0]?.n ?? 0;
        out.push({ table: table.table_name, hasTenant: false, total, emptyTenants: [] });
      }
    }
  };
  await Promise.all(Array.from({ length: COVERAGE_CONCURRENCY }, worker));
  return out.sort((a, b) => a.table.localeCompare(b.table));
}

const profileFor = (t: TenantRow) => defaultProfile({ tenantSlug: t.slug, legalName: t.legal_name || t.name, country: t.country, currency: t.currency, timezone: t.timezone }, new Date().getUTCFullYear());

function report(rows: TableCoverage[], tenantCount: number): void {
  const empty = rows.filter((r) => r.total === 0 || r.emptyTenants.length > 0);
  console.info(`\n[setup] coverage: ${rows.length} tables; ${rows.filter((r) => r.total === 0).length} empty everywhere; ${empty.length} empty for at least one of ${tenantCount} companies`);
  printTable(empty.map((r) => {
    const cls = classifyTable(r.table, r.hasTenant);
    const reason = emptyReason(r.table, cls);
    return { table: r.table, class: cls, rows: r.total, empty_for: r.hasTenant ? `${r.emptyTenants.length}/${tenantCount}` : "global", reason: reason ? EMPTY_REASON_TEXT[reason] : DRY ? "will be filled by the seeders" : "seeder found no source rows for it" };
  }));
}

async function main(): Promise<void> {
  const url = migrationUrl();
  await confirmTarget(url, DRY ? "Dry-run platform setup (read-only)" : "Run platform setup");
  const pool = openPool(url, DRY, COVERAGE_CONCURRENCY);
  try {
    const migrations = await pending(pool);
    // Installed now, or installed by a pending migration (applied in step 2 before step 7 runs).
    const hasReadModel = Boolean((await pool.query<{ f: string | null }>("select to_regprocedure('dash_refresh_dirty(interval)')::text f")).rows[0]?.f)
      || migrations.some((m) => readFileSync(`db/migrations/${m.tag}.sql`, "utf8").includes("dash_refresh_dirty("));
    let tenants = await loadTenants(pool);
    const needMaster: TenantRow[] = [];
    for (const t of tenants) if (await tenantTx(pool, t.id, false, (db) => tenantNeedsMaster(db, t.id))) needMaster.push(t);
    const employeeCounts = new Map((await pool.query<{ tenant_id: string; n: number }>("select tenant_id::text, count(*)::int n from employees group by 1")).rows.map((r) => [r.tenant_id, r.n]));
    const blank = tenants.filter((t) => !employeeCounts.get(t.id));
    const before = await coverage(pool, tenants);
    const targets = fillTargets(before);
    const steps = planSetup({ pendingMigrations: migrations.length, tenantsWithoutMaster: needMaster.map((t) => t.slug), blankTenants: blank.map((t) => t.slug), fillTables: targets.length, readModelRefresh: hasReadModel },
      { dryRun: DRY, skipDemo: has("skip-demo"), skipMaster: has("skip-master") });
    console.info(`\n[setup] plan${DRY ? " (dry run: nothing is written)" : ""}:`);
    printTable(steps.map((s, i) => ({ step: i + 1, id: s.id, run: s.run ? "yes" : "skip", detail: s.detail })));
    const on = (id: string) => steps.find((s) => s.id === id)?.run ?? false;

    if (on("migrate")) {
      const viaReconcile = legacyRows > 0 || outOfOrder;
      if (DRY) console.info(`\n[setup] migrate: would ${viaReconcile ? "run db:reconcile --apply (ledger mismatch / out-of-order)" : "run db:migrate"} and apply ${migrations.map((m) => m.tag).join(", ")}`);
      else run("migrate", "npm", viaReconcile ? ["run", "db:reconcile", "--", "--apply"] : ["run", "db:migrate"]);
    }
    run("sync UI config", "npx", ["tsx", "scripts/demo/sync-ui-config.ts", ...(DRY ? ["--dry-run"] : [])]);

    // Global reference rows (countries, statutory forms, integration catalogue) for every company's country; then
    // full master data for companies that have none. Existing rows are never touched.
    console.info("\n[setup] master data");
    for (const t of tenants) {
      const full = on("master_data") && needMaster.some((n) => n.id === t.id);
      const plan = buildMasterPlan(profileFor(t));
      const scoped = full ? plan : { ...plan, rows: plan.rows.filter((r) => r.scope === "global") };
      const result = await tenantTx(pool, t.id, !DRY, (db) => applyMasterPlan(db, t.id, scoped, !DRY));
      const missing = result.tables.filter((r) => r.planned > r.existing);
      if (missing.length) console.info(`  ${t.slug}${full ? " (full)" : " (global references)"}: ${missing.map((r) => `${r.table} ${DRY ? "+" : ""}${DRY ? r.planned - r.existing : r.inserted}`).join(", ")}`);
    }

    if (on("demo_tenants")) {
      for (const t of blank) {
        const args = ["tsx", "scripts/demo/demo-data.ts", "--mode", "seed", "--tenant", t.slug, "--modules", DEMO_MODULES, ...(t.country ? ["--countries", t.country.toLowerCase()] : [])];
        if (DRY) console.info(`\n[setup] demo workforce: would run npx ${args.join(" ")} --apply`);
        else run(`demo workforce ${t.slug}`, "npx", [...args, "--apply"]);
      }
    }

    if (on("fill_empty")) {
      if (DRY) {
        console.info(`\n[setup] fill empty: would run seed-fill-gaps.ts --apply and the derived fillers for ${targets.length} table(s)`);
      } else {
        run("fill gaps", "npx", ["tsx", "scripts/demo/seed-fill-gaps.ts", "--apply"]);
        tenants = await loadTenants(pool);
        for (const t of tenants) {
          const outcome = await tenantTx(pool, t.id, true, (db) => fillEmptyTables(db, t.id));
          console.info(`  ${t.slug}: ${outcome.map((o) => `${o.section} +${o.inserted}${o.error ? ` (failed: ${o.error})` : ""}`).join(", ")}`);
        }
      }
    }

    if (on("read_models")) {
      if (DRY) console.info("\n[setup] read models: would run select dash_refresh_dirty(interval '0')");
      else console.info(`\n[setup] read models: ${(await pool.query<{ n: number }>("select dash_refresh_dirty(interval '0') n")).rows[0]?.n ?? 0} dashboard(s) refreshed`);
    }

    if (on("knowledge")) {
      if (DRY) console.info("\n[setup] knowledge: would sync the platform scope of the assistant knowledge base");
      else {
        const { syncKnowledge, createPgDb } = await import("../../src/server/ai/nucleus/knowledge-sync");
        const knowledgeDb = createPgDb(process.env.MIGRATION_DATABASE_URL ?? "");
        try {
          const result = await syncKnowledge({ scope: "all" }, { db: knowledgeDb });
          console.info(`\n[setup] knowledge: ${result.upserted} row(s) written, ${result.removed} removed${result.keywordOnly ? " (keyword-only)" : `, ${result.embedded} embedded`}`);
        } catch (error) {
          console.info(`\n[setup] knowledge: skipped (${error instanceof Error ? error.message.replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>") : "unknown error"})`);
        } finally {
          await knowledgeDb.close();
        }
      }
    }

    report(DRY ? before : await coverage(pool, tenants), tenants.length);
    console.info(DRY ? "\nDry run complete. Nothing was written." : "\nPlatform setup complete.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
