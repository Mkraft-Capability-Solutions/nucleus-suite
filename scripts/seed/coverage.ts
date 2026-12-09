/**
 * Coverage report for a company's seed data.
 *   npm run seed:coverage [-- --tenant nucleus-suite] [--sheet <path>] [--no-cockpits]
 * Prints: workbook scenarios / acceptance tests / test cases -> covered or not (with the reason), every tenant table with its row count,
 * tables under 10 rows that a page or API reads, duplicate rows on natural keys (reported only, never edited), and the cockpit
 * endpoints that would answer "not available". Read-only.
 */
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join } from "node:path";
import { config } from "dotenv";
import { Pool } from "pg";
import { MASTER_FILE, readMasterSheet, SHEETS_DIR, sliceFor } from "./sheet-reader";
import type { Row } from "./sheet-schema";
import { REPORTING_SQL, UNNAMED_CODES_SQL } from "./checks";
import { bucketOf } from "./reconcile";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };
const has = (n: string) => argv.includes(`--${n}`);
/** A table is "thin" below this many rows. */
const THIN_ROWS = 10;
/** Per cockpit: give up after this long (the owner pool may be slow). */
const COCKPIT_TIMEOUT_MS = 40_000;
const SEEDED = "attributes->>'source' = 'seed_sheet'";

/** Per demo point: named data checks (SQL returns a count; `min` rows needed). `$1` is the tenant id as text. */
type Check = { label: string; sql: string; min?: number };
const t = (table: string, where = "true") => `select count(*)::int n from "${table}" where tenant_id::text = $1 and ${where}`;
export const POINT_CHECKS: Readonly<Record<number, readonly Check[]>> = {
  1: [{ label: "punches", sql: t("attendance_punches") }, { label: "break register", sql: t("attendance_breaks") }],
  2: [{ label: "contractual employees (no rest days)", sql: t("employees", "worker_category = 'WC-CONT'") }],
  3: [{ label: "third-party employees", sql: t("employees", "worker_category = 'WC-3PE'") }, { label: "third-party helpers", sql: t("employees", "worker_category = 'WC-3PH'") }],
  4: [{ label: "rest-day/holiday-only overtime employees", sql: t("employees", "ot_eligibility = 'REST_DAY_HOLIDAY_ONLY'") }],
  5: [{ label: "three-level leave approvals", sql: t("leave_approvals", "level::text ~ '3'") }, { label: "scenario leave requests", sql: t("leave_requests", SEEDED) }],
  6: [{ label: "comp-off credits (incl. consumed / lapsing)", sql: t("comp_off_grants", SEEDED), min: 3 }],
  7: [{ label: "accrual rules from the sheet", sql: t("accrual_rules", SEEDED), min: 5 }, { label: "leave schemes", sql: t("leave_policies", SEEDED), min: 2 }],
  8: [{ label: "employees at 3+ locations", sql: `select (count(distinct location) >= 3)::int n from employees where tenant_id::text = $1` }],
  9: [{ label: "loans with guarantors", sql: t("loan_guarantors"), min: 3 }, { label: "loans from the register", sql: t("employee_loans", SEEDED), min: 3 }],
  10: [{ label: "overtime entries", sql: t("overtime_entries", SEEDED) }, { label: "payroll runs", sql: t("payroll_runs"), min: 2 }],
  11: [{ label: "gate passes", sql: t("gate_passes", SEEDED) }],
  12: [{ label: "attendance exceptions", sql: t("attendance_exceptions") }, { label: "attendance rules", sql: t("attendance_policies", SEEDED) }],
  13: [{ label: "shifts from the sheet", sql: t("shifts", SEEDED), min: 3 }, { label: "attendance days", sql: t("attendance_days") }],
  14: [{ label: "ERP records", sql: t("vp_erp_records") }],
  15: [{ label: "GL mappings", sql: t("gl_mappings") }, { label: "GL journal batches", sql: t("vp_gl_batches") }],
  16: [{ label: "exit cases", sql: t("offboarding_cases") }, { label: "clearance items", sql: t("clearance_items") }, { label: "settlements", sql: t("full_final_settlements") }],
  17: [{ label: "statutory calendar", sql: t("compliance_calendar_items", SEEDED), min: 5 }, { label: "statutory returns", sql: t("statutory_returns", SEEDED) }],
  18: [{ label: "recognition", sql: t("recognition_events"), min: 2 }],
  19: [{ label: "referrals", sql: t("referrals") }, { label: "referral awards", sql: t("referral_awards") }],
  20: [{ label: "announcements", sql: t("announcements"), min: 3 }],
  21: [{ label: "letter templates", sql: t("letter_templates") }],
  22: [{ label: "org units with a parent", sql: t("departments", "parent_department_id is not null"), min: 3 }, { label: "one reporting root", sql: `select (count(*) filter (where manager_employee_id is null) = 1)::int n from employees where tenant_id::text = $1` }],
  23: [{ label: "assets issued", sql: t("asset_assignments") }, { label: "induction programmes", sql: t("induction_programs") }],
  24: [{ label: "vacant positions", sql: t("positions", `${SEEDED} and attributes->>'status' = 'vacant'`) }, { label: "requisitions", sql: t("job_requisitions") }],
  25: [{ label: "sanctioned manpower lines", sql: t("manpower_plan_lines", SEEDED), min: 5 }],
  26: [{ label: "Form F instance", sql: t("statutory_returns", `${SEEDED} and attributes->>'name' ilike 'Form F%'`) }],
};

/** Keyword in a test case's area -> demo points whose data it needs. */
const AREA_POINTS: ReadonlyArray<[RegExp, number[]]> = [
  [/overtime|\bot\b/i, [4, 10]], [/comp-?off|coff/i, [6]], [/leave|accrual|\bel\b|\bcl\b/i, [5, 7]], [/attend|punch|shift|grace|late|midnight|break/i, [1, 12, 13]], [/loan|advance/i, [9]], [/gate/i, [11]],
  [/payroll|salary|pay/i, [8, 10, 15]], [/exit|f&f|settle|clearance/i, [16]], [/statutory|compliance|form|factory/i, [17, 26]], [/recruit|requisition|position|manpower/i, [24, 25]],
  [/org|hierarch|employee/i, [22]], [/recogni|referral|announce/i, [18, 19, 20]], [/erp|gl\b/i, [14, 15]],
];

type Result = { id: string; kind: string; title: string; points: number[]; status: "covered" | "not covered"; reason: string };

async function runCheck(pool: Pool, tenant: string, c: Check): Promise<{ ok: boolean; detail: string }> {
  try {
    const n = Number((await pool.query<{ n: number }>(c.sql, [tenant])).rows[0]?.n ?? 0);
    return { ok: n >= (c.min ?? 1), detail: `${c.label}: ${n}${c.min ? ` (need ${c.min})` : ""}` };
  } catch (e) { return { ok: false, detail: `${c.label}: unreadable (${String((e as Error).message).slice(0, 50)})` }; }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const f of readdirSync(dir)) { const p = join(dir, f); const st = statSync(p); if (st.isDirectory()) walk(p, out); else if (/\.(ts|tsx|js|mjs)$/.test(f) && !/\.test\./.test(f)) out.push(p); }
  return out;
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 15_000, options: "-c default_transaction_read_only=on" });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  pool.on("error", () => undefined);
  try {
    const sheet0 = flag("sheet") ?? join(SHEETS_DIR, MASTER_FILE);
    const planned = existsSync(sheet0) ? readMasterSheet(sheet0).tabs["00_companies"]!.map((r) => String(r.slug)) : ["nucleus-suite"];
    const slugs = flag("tenant") ? [flag("tenant")!] : planned;
    for (const slug of slugs) {
      const exists = (await pool.query<{ id: string }>("select id::text from tenants where slug = $1", [slug])).rows[0];
      if (!exists) { console.info(`\n######## ${slug}: company does not exist yet (nothing to report)`); continue; }
      console.info(`\n######## ${slug}`);
      await coverageFor(pool, slug, exists.id);
    }
  } finally {
    await pool.end();
  }
}

async function coverageFor(pool: Pool, slug: string, tenant: string): Promise<void> {
  {
    const tables = (await pool.query<{ t: string }>(`select c.table_name t from information_schema.columns c join information_schema.tables x on x.table_schema = c.table_schema and x.table_name = c.table_name
      where c.table_schema = 'public' and c.column_name = 'tenant_id' and x.table_type = 'BASE TABLE' order by 1`)).rows.map((r) => r.t);
    const counts = new Map<string, number>();
    for (let i = 0; i < tables.length; i += 40) {
      const part = tables.slice(i, i + 40);
      const r = await pool.query<{ t: string; n: number }>(part.map((n) => `select '${n}' t, count(*)::int n from "${n}" where tenant_id::text = $1`).join(" union all "), [tenant]);
      for (const row of r.rows) counts.set(row.t, row.n);
    }
    // 1. scenarios
    const sheet = flag("sheet") ?? join(SHEETS_DIR, MASTER_FILE);
    const rows: Row[] = existsSync(sheet) ? readMasterSheet(sheet).tabs["18_scenarios"]! : [];
    const cache = new Map<number, { ok: boolean; why: string }>();
    const point = async (p: number) => {
      if (cache.has(p)) return cache.get(p)!;
      const res = await Promise.all((POINT_CHECKS[p] ?? []).map((c) => runCheck(pool, tenant, c)));
      const v = { ok: res.length > 0 && res.every((x) => x.ok), why: res.filter((x) => !x.ok).map((x) => x.detail).join("; ") || (res.length ? "" : "no data check defined") };
      cache.set(p, v); return v;
    };
    const results: Result[] = [];
    for (const r of rows) {
      const kind = String(r.kind);
      const points = kind === "scenario" ? [Number(r.point)] : (AREA_POINTS.find(([re]) => re.test(`${r.point} ${r.title}`))?.[1] ?? []);
      const checked = await Promise.all(points.filter((p) => Number.isFinite(p)).map(async (p) => ({ p, ...(await point(p)) })));
      const bad = checked.filter((c) => !c.ok);
      results.push({ id: String(r.id), kind, title: String(r.title).slice(0, 70), points: checked.map((c) => c.p),
        status: checked.length && !bad.length ? "covered" : "not covered", reason: !checked.length ? "no mapped data requirement (UI/logic test)" : bad.map((b) => `P${b.p}: ${b.why}`).join(" | ") });
    }
    console.info("\n== Scenario coverage ==");
    for (const kind of ["scenario", "acceptance", "testcase"]) {
      const list = results.filter((r) => r.kind === kind);
      const cov = list.filter((r) => r.status === "covered").length;
      console.info(`${kind}: ${cov}/${list.length} covered`);
    }
    for (const r of results.filter((x) => x.kind === "scenario")) console.info(`  ${r.id.padEnd(7)} ${r.status.padEnd(12)} ${r.title.padEnd(72)} ${r.status === "covered" ? "" : r.reason}`);
    for (const r of results.filter((x) => x.kind !== "scenario" && x.status !== "covered").slice(0, has("all") ? 999 : 12)) console.info(`  ${r.id.padEnd(7)} ${r.status.padEnd(12)} ${r.title.padEnd(72)} ${r.reason}`);
    // 2. tables
    const sources = walk("src/server").concat(walk("src/app/api")).map((f) => readFileSync(f, "utf8")).join("\n");
    const readBy = (name: string) => new RegExp(`\\b(from|join|into|update)\\s+"?(public\\.)?${name}\\b`, "i").test(sources) || sources.includes(`"${name}"`);
    console.info("\n== Tenant tables (row count) ==");
    const entries = [...counts.entries()];
    console.info(`${entries.length} tables; empty ${entries.filter(([, n]) => n === 0).length}; under ${THIN_ROWS} rows ${entries.filter(([, n]) => n < THIN_ROWS).length}; with data ${entries.filter(([, n]) => n >= THIN_ROWS).length}`);
    console.info(entries.map(([n, c]) => `${n}=${c}`).join(" "));
    const thin = entries.filter(([name, n]) => n < THIN_ROWS && readBy(name));
    console.info(`\nThin tables (<${THIN_ROWS} rows) that a page or API reads: ${thin.length}`);
    console.info(thin.map(([n, c]) => `${n}=${c}`).join(" "));
    // 3. duplicates
    console.info("\n== Duplicates on natural keys (reported only) ==");
    const keyed: Array<[string, string[]]> = [["employees", ["employee_code"]], ["memberships", ["user_id"]], ["payroll_run_employees", ["payroll_run_id", "employee_id"]], ["payslips", ["payroll_run_employee_id"]],
      ["leave_requests", ["employee_id", "starts_on", "ends_on"]], ["attendance_days", ["employee_id", "attendance_date"]], ["leave_balances", ["employee_id", "leave_type", "as_of_date"]],
      ["review_participants", ["review_cycle_id", "employee_id"]], ["applications", ["candidate_id", "requisition_id"]]];
    const cols = new Map<string, Set<string>>();
    for (const r of (await pool.query<{ t: string; c: string }>(`select table_name t, column_name c from information_schema.columns where table_schema = 'public'`)).rows) (cols.get(r.t) ?? cols.set(r.t, new Set()).get(r.t)!).add(r.c);
    let dupTables = 0;
    const report = async (label: string, table: string, expr: string[]) => {
      const sql = `select count(*)::int groups, coalesce(sum(n), 0)::int rows, coalesce(sum(n - 1), 0)::int extra from (select count(*) n from "${table}" where tenant_id::text = $1 ${expr.filter((e) => e.startsWith("attributes")).map((e) => `and ${e} is not null`).join(" ")} group by ${expr.join(", ")} having count(*) > 1) d`;
      const r = (await pool.query<{ groups: number; rows: number; extra: number }>(sql, [tenant])).rows[0]!;
      if (r.groups) { dupTables += 1; console.info(`  ${label}: ${r.groups} duplicated key(s), ${r.extra} surplus row(s)`); }
    };
    for (const [table, key] of keyed) if (cols.has(table) && key.every((k) => cols.get(table)!.has(k))) await report(`${table} (${key.join(", ")})`, table, key);
    for (const table of tables) if (cols.get(table)?.has("attributes") && !keyed.some(([k]) => k === table)) {
      // A row's code is unique only within its parent rows (run employee + component, return + employee, group + period),
      // so the key is the code plus every foreign-key column of the table; grouping by code alone reports false duplicates.
      const parents = [...cols.get(table)!].filter((c) => c.endsWith("_id") && c !== "tenant_id").sort();
      const key = [...parents, `attributes->>'code'`];
      try { await report(`${table} (${[...parents, "attributes.code"].join(", ")})`, table, key); } catch { /* no code in attributes */ }
    }
    console.info(dupTables ? `  ${dupTables} table(s) with duplicates (finalized payroll runs are reported only, never edited)` : "  none");
    // 4. per-company section: the 26 client points with evidence, named codes, reporting tree, attendance reconciliation
    await companySection(pool, slug, tenant, sheet);
    // 5. cockpits
    if (!has("no-cockpits")) await cockpits(tenant);
  }
}

/** Evidence per client point (`01_Scenario_Map`), the consistency checks and, for the demo-workbook companies, the attendance reconciliation read back from the database. */
async function companySection(pool: Pool, slug: string, tenant: string, sheet: string): Promise<void> {
  console.info(`\n== Company section: ${slug} ==`);
  const named = (await pool.query<{ n: number }>(UNNAMED_CODES_SQL, [tenant])).rows[0]!.n;
  const tree = (await pool.query<{ roots: number; foreign_managers: number; employees: number }>(REPORTING_SQL, [tenant])).rows[0]!;
  console.info(`  employees ${tree.employees}; employees whose department/location code has no named row: ${named} (must be 0) ${named === 0 ? "OK" : "FAIL"}; without manager ${tree.roots}; manager outside the company ${tree.foreign_managers}`);
  console.info(`  client points (26): evidence = the rows the data check found for this company`);
  let covered = 0;
  for (let p = 1; p <= 26; p += 1) {
    const res = await Promise.all((POINT_CHECKS[p] ?? []).map((c) => runCheck(pool, tenant, c)));
    const ok = res.length > 0 && res.every((x) => x.ok);
    if (ok) covered += 1;
    console.info(`  P${String(p).padEnd(2)} ${ok ? "covered    " : "not covered"} ${res.map((x) => x.detail).join("; ") || "no data check defined"}`);
  }
  console.info(`  client points covered: ${covered}/26`);
  const rows = existsSync(sheet) ? sliceFor(readMasterSheet(sheet), slug).tabs["30_expected_attendance"] ?? [] : [];
  if (!rows.length) return;
  const days = (await pool.query<{ code: string; d: string; status: string; net: number; ot: number }>(`select e.employee_code code, d.attendance_date::text d, d.status, d.productive_minutes net, d.payable_ot_minutes ot from attendance_days d join employees e on e.id = d.employee_id and e.tenant_id = d.tenant_id where d.tenant_id::text = $1`, [tenant])).rows;
  const by = new Map(days.map((d) => [`${d.code}|${d.d}`, d]));
  let engineRows = 0, status = 0, net = 0, ot = 0, full = 0, calendar = 0;
  const bad: string[] = [];
  for (const e of rows) {
    const d = by.get(`${String(e.employee)}|${String(e.date)}`);
    if (!d) { calendar += 1; continue; }
    engineRows += 1;
    const okS = bucketOf(String(e.expected_status)) === ({ present: "Present", half_day: "Half day", absent: "Absent" } as Record<string, string>)[d.status];
    const okN = Number(e.net_minutes) === d.net, okO = Number(e.overtime_minutes) === d.ot;
    if (okS) status += 1; if (okN) net += 1; if (okO) ot += 1; if (okS && okN && okO) full += 1;
    else if (bad.length < 10) bad.push(`${String(e.record)} ${String(e.employee)} ${String(e.date)} expected ${String(e.expected_status)} net ${String(e.net_minutes)} ot ${String(e.overtime_minutes)}; database ${d.status} net ${d.net} ot ${d.ot}`);
  }
  console.info(`  attendance reconciliation (database vs 21_Expected_Attendance): ${rows.length} expected rows; ${engineRows} have computed days; ${calendar} calendar rows without punches`);
  console.info(`    status ${status}/${engineRows}; net minutes ${net}/${engineRows}; overtime ${ot}/${engineRows}; fully matched ${full}/${engineRows}`);
  for (const b of bad) console.info(`    ${b}`);
}

async function cockpits(tenantId: string): Promise<void> {
  console.info("\n== Cockpit endpoints (service functions called with an owner access context) ==");
  try {
    const { systemAccess } = await import("../../src/server/jobs/worker");
    const access = await systemAccess(tenantId);
    const calls: Array<[string, () => Promise<unknown>]> = [
      ["people-command-centre", async () => (await import("../../src/server/cockpits/people-command-centre")).buildPeopleCommandCentre(access)],
      ["hr-operations-console", async () => (await import("../../src/server/cockpits/hr-operations-console")).buildHrOperationsConsole(access)],
      ["manager-cockpit", async () => (await import("../../src/server/cockpits/manager-cockpit")).buildManagerCockpit(access)],
      ["employee-home", async () => (await import("../../src/server/cockpits/employee-home")).buildEmployeeHome(access)],
      ["attendance-intelligence", async () => (await import("../../src/server/cockpits/attendance-intelligence")).loadAttendanceIntelligence(access)],
      ["payroll-control-room", async () => (await import("../../src/server/cockpits/payroll-control-room")).loadPayrollControlRoom(access, { runId: null })],
      ["talent-acquisition-command", async () => (await import("../../src/server/cockpits/talent-acquisition-command")).loadTalentAcquisitionCommand(access)],
      ["capability-intelligence", async () => (await import("../../src/server/cockpits/capability-intelligence")).readCapabilityIntelligence(access)],
      ["nucleus-intelligence", async () => (await import("../../src/server/cockpits/nucleus-intelligence")).readNucleusIntelligence(access)],
    ];
    for (const [name, call] of calls) {
      try {
        const out = await Promise.race([call(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`timed out after ${COCKPIT_TIMEOUT_MS / 1000}s`)), COCKPIT_TIMEOUT_MS))]);
        const gaps: string[] = [];
        const visit = (v: unknown, path: string, depth: number) => {
          if (!v || typeof v !== "object" || depth > 8) return;
          const o = v as Record<string, unknown>;
          if (o.available === false) gaps.push(`${path} (source unavailable)`);
          if (o.state === "empty" && typeof o.title === "string") gaps.push(`${o.title} (empty panel)`);
          if (Array.isArray(o.unavailableSources)) for (const u of o.unavailableSources) gaps.push(`${typeof u === "string" ? u : JSON.stringify(u).slice(0, 60)} (unavailable)`);
          for (const [k, x] of Object.entries(o)) visit(x, `${path}.${k}`, depth + 1);
        };
        visit(out, name, 0);
        console.info(`  ${name.padEnd(28)} ${gaps.length ? `NOT AVAILABLE x${gaps.length}: ${[...new Set(gaps)].slice(0, 8).join("; ")}` : "all sources available"}`);
      } catch (e) { console.info(`  ${name.padEnd(28)} failed to evaluate: ${String((e as Error).message).slice(0, 90)}`); }
    }
  } catch (e) { console.info(`  could not build an access context (${String((e as Error).message).slice(0, 100)}); cockpit check skipped`); }
}

main().then(() => process.exit(0)).catch((e: unknown) => { console.error((e instanceof Error ? e.message : String(e)).replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>")); process.exit(1); });
