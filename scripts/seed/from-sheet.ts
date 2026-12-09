/**
 * One-click load of the seed master sheet into the database configured in .env.local.
 *
 *   npm run seed:from-sheet                     dry run: validates every tab, prints errors as tab / row / column and the counts it would write
 *   npm run seed:from-sheet -- --apply          master data -> workforce -> scenarios -> demo logins -> volume -> coverage
 *   npm run seed:from-sheet -- --sheet <path>   another copy of the master sheet
 *   --logins-only  creates / updates only the demo accounts (20_demo_logins) of the companies that already exist
 *   flags: --tenant <slug> (limit the run to one company of 00_companies)  --skip-volume  --i-know (production guard, as the other seed scripts)
 *
 * The dry run executes every step inside one transaction and rolls it back, so the counts are exactly what --apply writes. A company that does not exist yet
 * cannot be loaded inside a transaction (its creation is the existing seed:company path), so its counts are estimated from the sheet rows and labelled so.
 * Idempotent: a re-run with an unchanged sheet writes 0 rows; an edited row updates in place by its natural code. Nothing is deleted.
 * Only one seed process may run at a time (the script refuses to start when another seed run is active).
 */
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { config } from "dotenv";
import { Pool } from "pg";
import { describeFresh } from "../../src/server/setup/fresh-database";
import { targetProblem } from "../../src/server/setup/seed-company";
import { bump, inOneTx, tx, type Env } from "./db";
import { loadMasterData } from "./load-master";
import { loadWorkforce } from "./load-workforce";
import { loadScenarios } from "./load-scenarios";
import { loadLogins } from "./load-logins";
import { loadWorkbookCompany } from "./load-workbook";
import { REPORTING_SQL, UNNAMED_CODES_SQL } from "./checks";
import { printReconciliation, reconcile } from "./reconcile";
import { MASTER_FILE, readMasterSheet, SHEETS_DIR, settingsOf, sliceFor, type MasterData } from "./sheet-reader";
import type { Row } from "./sheet-schema";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const has = (n: string) => argv.includes(`--${n}`);

function otherSeedRunning(): string | null {
  // Own process tree (this script, the tsx loader and npm that started it) never counts as "another" seed.
  const rows = spawnSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" }).stdout.split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3]! }));
  const parentOf = new Map(rows.map((row) => [row.pid, row.ppid]));
  const ancestors = new Set<number>();
  for (let pid: number | undefined = process.pid; pid && !ancestors.has(pid); pid = parentOf.get(pid)) ancestors.add(pid);
  const isOwnDescendant = (pid: number) => { for (let p: number | undefined = pid; p; p = parentOf.get(p)) { if (p === process.pid) return true; if (p <= 1) break; } return false; };
  const hit = rows.find((row) => /seed-(company|volume)\.ts|seed\/from-sheet\.ts/.test(row.command)
    && !ancestors.has(row.pid) && !isOwnDescendant(row.pid) && !/(^|\s)(ps|grep)\s/.test(row.command));
  return hit ? `${hit.pid} ${hit.command}`.slice(0, 120) : null;
}

/** Tab -> tables it writes, one row each (estimate for a company that does not exist yet). `n` overrides the row count. */
const ESTIMATE: ReadonlyArray<{ tab: string; tables: string[]; n?: (rows: Row[], t: Record<string, Row[]>) => number }> = [
  { tab: "01_legal_entities", tables: ["legal_entities", "establishments", "business_units"] }, { tab: "02_locations", tables: ["locations", "location_master"] },
  { tab: "03_org_units", tables: ["departments", "cost_centers"] }, { tab: "04_designations", tables: ["job_profiles", "grades"] }, { tab: "05_worker_classes", tables: ["worker_categories"] },
  { tab: "06_shifts", tables: ["shifts", "shift_master"] }, { tab: "07_attendance_rules", tables: ["attendance_policies"] },
  { tab: "08_holidays", tables: ["holidays"], n: (rows) => rows.reduce((a, r) => a + String(r.applicable_locations).split(",").length, 0) },
  { tab: "09_sanctioned_manpower", tables: ["manpower_plan_lines", "vp_manpower_lines"] }, { tab: "10_positions", tables: ["positions"] }, { tab: "13_leave_types", tables: ["leave_types"] },
  { tab: "14_leave_policies", tables: ["accrual_rules"] }, { tab: "15_loan_products", tables: ["loan_products"] }, { tab: "16_statutory_calendar", tables: ["compliance_calendar_items"] },
  { tab: "17_statutory_forms", tables: ["statutory_returns"] }, { tab: "21_loans", tables: ["loans", "employee_loans"] }, { tab: "22_loan_guarantors", tables: ["loan_guarantors"] },
  { tab: "23_gate_passes", tables: ["gate_passes"] }, { tab: "24_overtime", tables: ["overtime_entries"] }, { tab: "25_compoff", tables: ["comp_off_grants"] }, { tab: "26_leave_requests", tables: ["leave_requests"] },
  { tab: "31_leave_ledger", tables: ["leave_ledger_entries"] }, { tab: "32_shift_roster", tables: ["shift_assignments"] }, { tab: "33_attendance_exceptions", tables: ["attendance_exceptions"] },
  { tab: "34_vendors", tables: ["contractor_organizations", "contractor_contracts"] }, { tab: "35_contractor_invoices", tables: ["contractor_invoices"] }, { tab: "20_demo_logins", tables: ["user", "memberships", "membership_roles"] },
];

function estimateCounts(slice: MasterData, workbook: boolean): Record<string, number> {
  const t = slice.tabs;
  const out: Record<string, number> = {};
  for (const e of ESTIMATE) { const rows = t[e.tab] ?? []; const n = e.n ? e.n(rows, t) : rows.length; if (n) for (const table of e.tables) out[table] = (out[table] ?? 0) + n; }
  out.grades = new Set((t["04_designations"] ?? []).map((r) => r.band)).size;
  out.cost_centers = (t["03_org_units"] ?? []).filter((r) => r.cost_centre).length;
  if (workbook) {
    const n = (t["11_employee_archetypes"] ?? []).length;
    Object.assign(out, { employees: n, people: n, employments: n });
    const punches = t["29_punch_events"] ?? [];
    if (punches.length) { out.attendance_punches = punches.length; out.attendance_days = new Set(punches.map((p) => `${p.employee}|${p.date}`)).size; }
  }
  return out;
}

const pad = (v: string | number, w: number) => String(v).padStart(w);

async function main(): Promise<void> {
  const apply = has("apply");
  const path = flag("sheet") ?? join(SHEETS_DIR, MASTER_FILE);
  const data = readMasterSheet(path);
  console.info(`Master sheet: ${path}`);
  console.info(`Validated ${Object.keys(data.counts).length} tabs, ${Object.values(data.counts).reduce((a, b) => a + b, 0)} rows; ${data.errors.length} error(s).`);
  if (data.errors.length) {
    console.error(`\n${data.errors.length} row error(s):`);
    for (const e of data.errors.slice(0, 200)) console.error(`  tab ${e.tab}, row ${e.row}, column ${e.column}: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const problem = targetProblem(url, process.env, has("i-know"));
  const target = describeFresh(url);
  console.info(`Target database: host=${target.host} database=${target.database}; mode ${apply ? "APPLY" : "dry run (rolled back)"}`);
  if (problem) throw new Error(problem);
  if (apply) { const other = otherSeedRunning(); if (other) throw new Error(`Another seed process is running: ${other}`); }
  const pool = new Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 15_000, idleTimeoutMillis: 30_000, keepAlive: true });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  pool.on("error", () => undefined);
  const only = flag("tenant");
  const summary: Array<{ slug: string; mode: string; insert: number; update: number }> = [];
  const failures: string[] = [];
  try {
    for (const company of data.tabs["00_companies"]!) {
      const slug = String(company.slug);
      if (only && only !== slug) continue;
      const workbook = Boolean(company.entity);
      console.info(`\n=== ${slug} (${String(company.name)}; ${String(company.profile)} profile; ${company.demo === "Y" ? "demo" : "real"}${workbook ? `; demo workbook entity ${String(company.entity)}` : ""}) ===`);
      const slice = sliceFor(data, slug);
      let t = (await pool.query<{ id: string; tz: string | null }>(`select t.id::text, coalesce(s.timezone, t.timezone, $2) tz from tenants t left join tenant_settings s on s.tenant_id = t.id where t.slug = $1`, [slug, String(company.timezone)])).rows[0];
      if (workbook) { const rec = reconcile(slice); printReconciliation((m) => console.info(`  ${m}`), rec); }
      if (!t) {
        const headcount = String(company.headcount);
        const args = ["tsx", "--conditions=react-server", "scripts/setup/seed-company.ts", "--company", String(company.name), "--slug", slug, "--headcount", headcount, "--email-domain", String(company.domain), "--owner-email", String(company.owner_email), "--yes", "--skip-volume", ...(workbook ? ["--shell-only"] : [])];
        if (!apply) {
          const est = estimateCounts(slice, workbook);
          console.info(`  company does not exist yet. Apply creates it through the existing path: npm run seed:company -- ${args.slice(3).join(" ")}`);
          console.info(`  ${workbook ? "The workbook rows are loaded as given after the shell is created." : `seed:company then generates ${headcount} employees with its operational data; the sheet profile redistributes them, and the 12-month volume phase follows.`}`);
          console.info(`  would insert (ESTIMATED from the sheet rows; exact counts need the company to exist), would update 0:`);
          let sum = 0;
          for (const [table, n] of Object.entries(est).sort(([a2], [b2]) => a2.localeCompare(b2))) { console.info(`    ${table.padEnd(34)} would insert ${pad(n, 5)}   would update ${pad(0, 5)}`); sum += n; }
          console.info(`    rows that would be inserted for ${slug}: ${sum} (plus the company shell and, for generated workforces, the generator's own rows)`);
          summary.push({ slug, mode: "estimate (company not created yet)", insert: sum, update: 0 });
          continue;
        }
        console.info(`  creating the company through seed:company${workbook ? " (shell only: company and master data; the workbook is loaded below)" : " (company, master data, workforce; volume follows below)"} ...`);
        // Company creation goes through the platform service, whose database rules accept a setup script only on an
        // owner-role session (platform.script_actor). This admin CLI child therefore uses the owner connection for its
        // application pool too; the running app keeps its restricted app_runtime connection.
        const ownerEnv = { ...process.env, ...(process.env.MIGRATION_DATABASE_URL ? { DATABASE_URL: process.env.MIGRATION_DATABASE_URL } : {}) };
        const created = spawnSync("npx", args, { stdio: "inherit", env: ownerEnv, timeout: 90 * 60_000 });
        if (created.status !== 0) throw new Error(`seed:company failed for ${slug} (exit ${created.status ?? "timeout"}).`);
        t = (await pool.query<{ id: string; tz: string | null }>(`select t.id::text, coalesce(s.timezone, t.timezone, $2) tz from tenants t left join tenant_settings s on s.tenant_id = t.id where t.slug = $1`, [slug, String(company.timezone)])).rows[0];
        if (!t) throw new Error(`Company ${slug} was not created.`);
      }
      const today = (await pool.query<{ d: string }>(`select to_char((now() at time zone $1)::date, 'YYYY-MM-DD') d`, [t.tz])).rows[0]!.d;
      const env: Env = { pool, tenantId: t.id, apply, today, timezone: String(company.timezone), log: (m) => console.info(`  ${m}`), counts: {} };
      const settings = settingsOf(slice);
      const checks: Array<[string, number, number]> = [];
      await inOneTx(env, async () => {
        await syncCompany(env, slug, company);
        if (has("logins-only")) { await loadLogins(env, slice, apply); return; }
        const refs = await loadMasterData(env, slice);
        console.info("  [1/4] master data done");
        let owner: Map<string, string>;
        if (workbook) {
          const wb = await loadWorkbookCompany(env, slice, refs);
          owner = wb.archetypeOwner;
          console.info(`  [2/4] workbook employees done: ${wb.employees} employees, ${wb.days} attendance days from punches`);
        } else {
          const wf = await loadWorkforce(env, slice, refs);
          owner = wf.archetypeOwner;
          console.info(`  [2/4] workforce done: ${wf.employees} employees; by location ${JSON.stringify(wf.byLocation)}`);
          if (Number(settings.headcount) && Number(settings.headcount) !== wf.employees) console.warn(`  warning: sheet headcount ${settings.headcount} differs from ${wf.employees} employees in the database.`);
        }
        await loadScenarios(env, slice, refs, owner);
        console.info("  [3/4] scenarios done");
        await loadLogins(env, slice, apply);
        console.info("  [4/4] demo logins done");
        const db = env.client!;
        const unnamed = (await db.query<{ n: number }>(UNNAMED_CODES_SQL, [env.tenantId])).rows[0]!.n;
        const tree = (await db.query<{ roots: number; foreign_managers: number; employees: number }>(REPORTING_SQL, [env.tenantId])).rows[0]!;
        const logins = (await db.query<{ n: number }>(`select count(*)::int n from memberships m join "user" u on u.id = m.user_id where m.tenant_id = $1::uuid and lower(u.email) = any($2::text[])`, [env.tenantId, (slice.tabs["20_demo_logins"] ?? []).map((r) => String(r.email).toLowerCase())])).rows[0]!.n;
        const archetypes = slice.tabs["11_employee_archetypes"] ?? [];
        const tops = workbook ? archetypes.filter((a) => !a.manager || !archetypes.some((m) => m.code === a.manager)).length : 1;
        checks.push(["employees whose department/location code has no named row (must be 0)", unnamed, 0], [`employees with no manager (must be ${tops}${workbook ? ": the workbook's own top, plus those who report to the other entity" : ""})`, tree.roots, tops], ["employees whose manager is outside the company (must be 0)", tree.foreign_managers, 0],
          [`demo logins present (sheet: ${(slice.tabs["20_demo_logins"] ?? []).length})`, logins, (slice.tabs["20_demo_logins"] ?? []).length]);
        if (workbook) checks.push([`employees = workbook rows (${(slice.tabs["11_employee_archetypes"] ?? []).length})`, tree.employees, (slice.tabs["11_employee_archetypes"] ?? []).length]);
        else if (Number(settings.headcount)) checks.push([`employees = headcount (${settings.headcount})`, tree.employees, Number(settings.headcount)]);
      });
      const rows = Object.entries(env.counts).filter(([, c]) => c.inserted + c.updated > 0).sort(([a2], [b2]) => a2.localeCompare(b2));
      console.info(`  ${apply ? "Written" : "Would be written (rolled back)"}: ${apply ? "inserted / updated" : "would insert / would update"}`);
      let ins = 0, upd = 0;
      for (const [table, c] of rows) { console.info(`    ${table.padEnd(34)} ${apply ? "inserted" : "would insert"} ${pad(c.inserted, 5)}   ${apply ? "updated" : "would update"} ${pad(c.updated, 5)}`); ins += c.inserted; upd += c.updated; }
      console.info(`    ${apply ? "rows written" : "rows that would be written"} for ${slug}: ${apply ? "inserted" : "would insert"} ${ins}, ${apply ? "updated" : "would update"} ${upd}${ins + upd === 0 ? "  (nothing to do: idempotent)" : ""}`);
      summary.push({ slug, mode: apply ? "applied" : "dry run (exact, rolled back)", insert: ins, update: upd });
      for (const [label, got, want] of checks) { const ok = got === want; console.info(`    check ${ok ? "OK  " : "FAIL"} ${label}: ${got}`); if (!ok) failures.push(`${slug}: ${label}: ${got}, expected ${want}`); }
      if (apply && !workbook && !has("skip-volume")) {
        const knobs: Record<string, string> = { NUCLEUS_SEED_RANDOM_SEED: settings.random_seed ?? "", NUCLEUS_SEED_HISTORY_MONTHS: settings.history_months ?? "", NUCLEUS_SEED_ATTRITION_QUARTERS: settings.attrition_quarters ?? "", NUCLEUS_SEED_ATTRITION_RATE: settings.attrition_rate ?? "", NUCLEUS_SEED_PRESENCE_RATE: settings.attendance_presence_rate ?? "" };
        console.info(`  Volume phase for ${slug} (existing generator, knobs from 19_volume_settings) ...`);
        const r = spawnSync("npx", ["tsx", "--conditions=react-server", "scripts/demo/seed-volume.ts", "--tenant", slug, "--apply", "--email-domain", String(company.domain), ...(has("i-know") ? ["--i-know"] : [])], { stdio: "inherit", env: { ...process.env, ...knobs } });
        if (r.status !== 0) throw new Error(`Volume phase failed for ${slug}.`);
      }
      if (apply) spawnSync("npx", ["tsx", "--conditions=react-server", "scripts/seed/coverage.ts", "--tenant", slug, "--no-cockpits"], { stdio: "inherit", env: process.env });
    }
    console.info("\n=== Summary ===");
    for (const x of summary) console.info(`  ${x.slug.padEnd(20)} ${x.mode.padEnd(38)} ${apply ? "inserted" : "would insert"} ${pad(x.insert, 6)}   ${apply ? "updated" : "would update"} ${pad(x.update, 6)}`);
    if (failures.length) { console.error(`\n${failures.length} validation failure(s):`); for (const f of failures) console.error(`  ${f}`); process.exitCode = 1; }
    if (!apply) console.info("\nDry run only. Nothing was written. Re-run with --apply.");
  } finally {
    await pool.end();
  }
}

/** The company's name, demo marker and industry (tenant settings), updated in place only when they differ. */
async function syncCompany(env: Env, slug: string, company: Record<string, unknown>): Promise<void> {
  await tx(env, async (db) => {
    const marker = { demo: company.demo === "Y", industry: company.industry, profile: company.profile, source: "seed_sheet", slug };
    const m = await db.query(`update tenant_settings set settings = settings || $2::jsonb, updated_at = now() where tenant_id = $1::uuid and (settings || $2::jsonb) is distinct from settings`, [env.tenantId, JSON.stringify(marker)]);
    bump(env, "tenant_settings", "updated", m.rowCount ?? 0);
    const n = await db.query(`update tenants set name = $2, updated_at = now() where id = $1::uuid and name is distinct from $2`, [env.tenantId, String(company.name)]);
    bump(env, "tenants", "updated", n.rowCount ?? 0);
  });
}

main().catch((error: unknown) => { console.error((error instanceof Error ? error.message : String(error)).replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>")); process.exit(1); });
