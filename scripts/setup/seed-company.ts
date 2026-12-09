/**
 * One command for the platform's own company: create it (if missing) and fill it with a complete demo workforce.
 *
 *   npm run seed:company -- --company "Nucleus Suite Pvt. Ltd." --headcount 180 --email-domain nucleus.com [--dry-run] [--yes]
 *   flags: --shell-only (company + master data, no generated workforce)  --slug nucleus-suite  --owner-email superadmin@<domain>  --no-link-existing-users  --i-know (production)
 *
 * Order: global reference data -> create company (createPlatformTenant: roles, entitlements, owner membership, audit) -> company
 * master data -> demo workforce (employees, existing users with employee ids, operational + gap fillers) -> derived rows ->
 * dashboards -> knowledge sync (if installed) -> coverage. Idempotent: re-running continues from what exists.
 * Never creates users, changes platform roles or passwords. Prints the host and database only; refuses the old us-east-2 host.
 * Reads MIGRATION_DATABASE_URL (and DATABASE_URL for the application pool) from the environment only.
 */
import { s3Config } from "../../src/server/storage/config";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import type { Pool } from "pg";
import { applyMasterPlan, tenantNeedsMaster } from "../../src/server/master-data/apply";
import { buildMasterPlan } from "../../src/server/master-data/plan";
import { defaultProfile } from "../../src/server/master-data/profile";
import { findExistingUsers, roleForUser } from "../../src/server/demo-data/existing-users";
import { fillEmptyTables } from "../../src/server/setup/fill-empty";
import { COMPANY_DEFAULTS, DEFAULT_COMPANIES, defaultCompany, planSeedCompany, slugFromName, targetProblem } from "../../src/server/setup/seed-company";
import { classifyTable, EMPTY_REASON_TEXT, emptyReason } from "../../src/server/setup/table-catalog";
import { confirmed } from "../../src/server/setup/pipeline";
import { MODULE_CATALOG } from "../../src/lib/entitlements/catalog";
import { applyGlobalMasterData } from "./global-reference";
import { argv, ask, flag, has, migrationUrl, noise, openPool, printTable, tenantTx } from "./shared";
import { describeFresh, EXTENSIONS } from "../../src/server/setup/fresh-database";

const DRY = has("dry-run");
const CHILD_TIMEOUT_MS = 60 * 60_000;
const SELECTED_DEFAULT = flag("default") ? defaultCompany(flag("default")!) : undefined;
const DOMAIN = (flag("email-domain") ?? SELECTED_DEFAULT?.emailDomain ?? COMPANY_DEFAULTS.emailDomain).toLowerCase();
const NAME = flag("company") ?? SELECTED_DEFAULT?.name ?? COMPANY_DEFAULTS.name;
const SLUG = flag("slug") ?? SELECTED_DEFAULT?.slug ?? slugFromName(NAME);
const HEADCOUNT = Number(flag("headcount") ?? SELECTED_DEFAULT?.headcount ?? COMPANY_DEFAULTS.headcount);
const OWNER_EMAIL = (flag("owner-email") ?? SELECTED_DEFAULT?.ownerEmail ?? `${COMPANY_DEFAULTS.ownerLocalPart}@${DOMAIN}`).toLowerCase();
const EXPAT_SHARE = SELECTED_DEFAULT?.expatShare ?? 0.08;
const LINK = !has("no-link-existing-users");
const PHASES = 7;
/** Runs only the volume phase (12 months of operating history) on an existing company; --skip-volume leaves it out. */
const VOLUME_ONLY = has("volume-only");
const SKIP_VOLUME = has("skip-volume");
/** Creates the company and its master data only (phases 1-2): the workforce is loaded from the demo workbook by seed:from-sheet, not generated. */
const SHELL_ONLY = has("shell-only");
/** Test hook: abort after this phase number to prove a re-run resumes cleanly. */
const FAIL_AFTER = flag("fail-after") ? Number(flag("fail-after")) : 0;

function run(label: string, args: string[]): void {
  console.info(`\n[company] ${label}`);
  const result = spawnSync("npx", args, { encoding: "utf8", env: process.env, timeout: CHILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  const lines = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.split("\n").filter((l) => l.trim() && !noise(l));
  for (const line of lines.slice(-30)) console.info(`  ${line.replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>")}`);
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status ?? "timeout"}).`);
}

/** Everything that can be checked before the first write. */
async function preflight(pool: Pool): Promise<string[]> {
  const problems: string[] = [];
  try { await pool.query("select 1"); } catch { return ["database is not reachable"]; }
  const journal = (JSON.parse(readFileSync("db/migrations/meta/_journal.json", "utf8")) as { entries: unknown[] }).entries.length;
  const applied = await pool.query<{ n: number }>("select count(*)::int n from drizzle.__drizzle_migrations").then((r) => r.rows[0]!.n, () => 0);
  if (applied < journal) problems.push(`schema is behind: ${applied} of ${journal} migrations applied (run npm run db:migrate)`);
  const counts = await pool.query<{ perms: number; enums: number }>("select (select count(*) from permissions)::int perms, (select count(*) from system_enums)::int enums").then((r) => r.rows[0]!, () => ({ perms: 0, enums: 0 }));
  if (!counts.perms) problems.push("permissions are empty (run npm run db:migrate)");
  if (!counts.enums) problems.push("system enums are empty (run npm run db:fresh or node scripts/seed-system-enums.mjs)");
  const ext = new Set((await pool.query<{ extname: string }>("select extname from pg_extension")).rows.map((r) => r.extname));
  for (const e of EXTENSIONS) if (e.required && !ext.has(e.name)) problems.push(`extension ${e.name} is not installed`);
  console.info(`Preflight: database reachable; migrations ${applied}/${journal}; permissions ${counts.perms}; vector extension ${ext.has("vector") ? "yes" : "no (keyword search only)"}; AI key ${process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY ? "set" : "not set (optional)"}; storage bucket ${s3Config() ? "set" : "not set (documents stored inline)"}`);
  return problems;
}

/** Real-result checks; returns every failure. */
async function verify(pool: Pool, tenantId: string, slug: string, headcount: number, ownerEmail: string, linked: boolean): Promise<string[]> {
  const failures: string[] = [];
  const q = async <T>(sql: string) => (await tenantTx(pool, tenantId, false, (db) => db.query<T>(sql, [tenantId]))).rows;
  const [e] = await q<{ n: number; codes: number; roots: number; badmgr: number }>(`select count(*)::int n, count(distinct employee_code)::int codes,
      count(*) filter (where manager_employee_id is null)::int roots,
      count(*) filter (where manager_employee_id is not null and not exists (select 1 from employees m where m.id = e.manager_employee_id and m.tenant_id = e.tenant_id))::int badmgr
    from employees e where tenant_id = $1`);
  if (e!.n !== headcount) failures.push(`employees: ${e!.n}, expected ${headcount}`);
  if (e!.codes !== e!.n) failures.push(`employee codes are not unique (${e!.codes} distinct of ${e!.n})`);
  if (e!.roots > 1) failures.push(`${e!.roots} employees have no reporting line (expected only the top one)`);
  if (e!.badmgr) failures.push(`${e!.badmgr} employees report to someone outside the company`);
  if (linked) {
    const [m] = await q<{ unlinked: number }>(`select count(*)::int unlinked from memberships where tenant_id = $1 and employee_id is null`);
    if (m!.unlinked) failures.push(`${m!.unlinked} membership(s) have no employee record`);
    const [o] = await q<{ role: string | null }>(`select (select m.role from memberships m join "user" u on u.id = m.user_id where m.tenant_id = $1 and lower(u.email) = '${ownerEmail.replace(/'/g, "''")}') role`);
    if (o!.role !== "owner") failures.push(`${ownerEmail} membership role is ${o!.role ?? "missing"}, expected owner`);
  }
  const [x] = await q<{ n: number }>(`select count(*)::int n from memberships m join employees e on e.id = m.employee_id where m.tenant_id = $1 and e.tenant_id <> m.tenant_id`);
  if (x!.n) failures.push(`${x!.n} membership(s) link an employee of another company`);
  console.info(`  employees ${e!.n}; distinct codes ${e!.codes}; top-level (no manager) ${e!.roots}; company ${slug}`);
  return failures;
}

async function coverage(pool: Pool, id: string): Promise<void> {
  const tables = (await pool.query<{ table_name: string }>(`select t.table_name from information_schema.tables t where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
    and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'tenant_id') order by 1`)).rows;
  const empty: Array<Record<string, string | number>> = [];
  let filled = 0;
  for (const t of tables) {
    const n = (await pool.query<{ n: number }>(`select exists (select 1 from "${t.table_name}" where tenant_id::text = $1)::int n`, [id])).rows[0]!.n;
    if (n > 0) { filled += 1; continue; }
    const cls = classifyTable(t.table_name, true); const reason = emptyReason(t.table_name, cls);
    empty.push({ table: t.table_name, class: cls, reason: reason ? EMPTY_REASON_TEXT[reason] : "no source rows for the seeder" });
  }
  console.info(`\n  coverage: ${filled}/${tables.length} company tables have rows; ${empty.length} empty`);
  printTable(empty);
  const final = await tenantTx(pool, id, false, (db) => db.query<{ email: string; role: string; employee_code: string | null }>(
    `select lower(u.email) email, m.role, e.employee_code from memberships m join "user" u on u.id = m.user_id left join employees e on e.id = m.employee_id and e.tenant_id = m.tenant_id where m.tenant_id = $1 order by e.employee_code nulls last, u.email`, [id]));
  console.info("\n  memberships");
  printTable(final.rows.map((r) => ({ user: r.email, role: r.role, employee: r.employee_code ?? "(none)" })));
}

async function main(): Promise<void> {
  if (!Number.isInteger(HEADCOUNT) || HEADCOUNT < 1 || HEADCOUNT > 5000) throw new Error("--headcount must be a whole number from 1 to 5000.");
  if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(DOMAIN)) throw new Error("--email-domain must be a hostname such as company.com.");
  const url = migrationUrl();
  const problem = targetProblem(url, process.env, has("i-know"));
  const target = describeFresh(url);
  console.info(`Target database: host=${target.host} database=${target.database}`);
  if (problem) throw new Error(problem);
  const pool = openPool(url, DRY, 4);
  try {
    const tenant = (await pool.query<{ id: string }>("select id::text from tenants where slug = $1", [SLUG])).rows[0];
    const owner = (await pool.query<{ id: string; name: string }>(`select id, name from "user" where lower(email) = $1`, [OWNER_EMAIL])).rows[0];
    const needsMaster = tenant ? await tenantTx(pool, tenant.id, false, (db) => tenantNeedsMaster(db, tenant.id)) : true;
    const employeeCount = tenant ? (await tenantTx(pool, tenant.id, false, (db) => db.query<{ n: number }>("select count(*)::int n from employees where tenant_id = $1", [tenant.id]))).rows[0]!.n : 0;
    const hasKnowledge = (await pool.query<{ r: string | null }>("select to_regclass('public.assistant_knowledge') r")).rows[0]!.r !== null || (await pool.query<{ r: string | null }>("select to_regclass('public.assistant_knowledge_chunks') r")).rows[0]!.r !== null;
    const steps = planSeedCompany({ dryRun: DRY, companyExists: Boolean(tenant), hasOwnerUser: Boolean(owner), masterDataMissing: needsMaster, employeeCount, headcount: HEADCOUNT, knowledge: hasKnowledge });
    console.info(`Company: ${NAME} (slug ${SLUG}); domain ${DOMAIN}; headcount ${HEADCOUNT}; owner ${OWNER_EMAIL}; link existing users: ${LINK ? "yes" : "no"}`);
    printTable(steps.map((s, i) => ({ step: i + 1, id: s.id, run: s.run ? "yes" : "skip", detail: s.detail })));

    // Role table: existing users on the domain (and members of the company), with the role each would receive.
    const users = await (async () => {
      if (tenant) return tenantTx(pool, tenant.id, false, (db) => findExistingUsers(db, tenant.id, DOMAIN));
      return (await pool.query<{ userId: string; name: string; email: string; membershipId: null; membershipEmployeeId: null; employeeId: null }>(
        `select id "userId", name, lower(email) email, null "membershipId", null "membershipEmployeeId", null "employeeId" from "user" where lower(email) like '%@' || $1 order by created_at, email`, [DOMAIN])).rows;
    })();
    printTable(users.map((u) => { const r = roleForUser(u.email, OWNER_EMAIL); return { user: u.email, role: u.membershipId ? "(existing membership kept)" : LINK ? r.code : "(no membership: --no-link-existing-users)", why: u.membershipId ? "already a member" : r.reason, employee: u.employeeId ? "has employee" : "will get one" }; }));
    if (!owner) throw new Error(`The owner user ${OWNER_EMAIL} does not exist. It is never invented: create it with npm run db:fresh, or pass --owner-email.`);
    const problems = await preflight(pool);
    if (problems.length) throw new Error(`Preflight failed:\n- ${problems.join("\n- ")}`);
    if (DRY) { console.info("\nPreflight passed. Dry run complete. Nothing was written."); return; }
    if (!has("yes")) {
      if (!process.stdin.isTTY) throw new Error("Not a terminal: pass --yes to confirm the target non-interactively.");
      if (!confirmed(await ask(`Create/fill "${NAME}" on ${target.host}/${target.database}? [y/N] `))) throw new Error("Cancelled.");
    }
    const started = Date.now();
    const phase = async (n: number, label: string, work: () => Promise<string>) => {
      const volumePhase = n === 5 || n === 7;
      if ((SHELL_ONLY && n > 2) || (VOLUME_ONLY && !volumePhase) || (SKIP_VOLUME && n === 5)) { console.info(`[${n}/${PHASES}] ${label} skipped`); return; }
      const t0 = Date.now();
      console.info(`[${n}/${PHASES}] ${label} ...`);
      const detail = await work();
      console.info(`[${n}/${PHASES}] ${label} done in ${Math.round((Date.now() - t0) / 1000)}s${detail ? `: ${detail}` : ""}`);
      if (FAIL_AFTER === n) throw new Error(`Forced failure after phase ${n} (--fail-after, resume test).`);
    };
    let tenantId = tenant?.id;
    await phase(1, "company", async () => {
      const global = await applyGlobalMasterData(pool);
      if (tenantId) return `exists; ${global} global reference rows added`;
      const { createPlatformTenant, createTenantSchema } = await import("../../src/server/platform-admin/service");
      const { scriptPrincipal } = await import("../../src/server/platform-control/policy");
      const created = await createPlatformTenant(
        scriptPrincipal("seed-company", { id: owner.id, email: OWNER_EMAIL, name: owner.name }),
        createTenantSchema.parse({ name: NAME, legalName: NAME, slug: SLUG, timezone: COMPANY_DEFAULTS.timezone, currency: COMPANY_DEFAULTS.currency, ownerName: owner.name, ownerEmail: OWNER_EMAIL, modules: MODULE_CATALOG.map((m) => m.key) }));
      tenantId = created.id;
      return `created ${created.slug} with ${created.modules.length} modules, owner membership for ${OWNER_EMAIL}`;
    });
    const id = tenantId!;
    await phase(2, "master data", async () => {
      if (!(await tenantTx(pool, id, false, (db) => tenantNeedsMaster(db, id)))) return "already present";
      const plan = buildMasterPlan(defaultProfile({ tenantSlug: SLUG, legalName: NAME, country: COMPANY_DEFAULTS.country, currency: COMPANY_DEFAULTS.currency, timezone: COMPANY_DEFAULTS.timezone }, new Date().getUTCFullYear()));
      const result = await tenantTx(pool, id, true, (db) => applyMasterPlan(db, id, plan, true));
      return `${result.tables.reduce((s, t) => s + t.inserted, 0)} rows`;
    });
    await phase(3, "workforce (employees, existing users, operational and gap fillers)", async () => {
      // Resume after a partial run whose workforce is already in place: go straight to the derived steps.
      if (has("skip-workforce")) return "skipped (--skip-workforce)";
      run("demo-data seed", ["tsx", "scripts/demo/demo-data.ts", "--mode", "seed", "--tenant", SLUG, "--headcount", String(HEADCOUNT),
        "--email-domain", DOMAIN, "--owner-email", OWNER_EMAIL, ...(LINK ? ["--link-existing-users"] : []), "--countries", COMPANY_DEFAULTS.country.toLowerCase(),
        "--modules", COMPANY_DEFAULTS.modules.join(","), "--documents", "offer,appointment,payslips,policy_ack,expat_records", "--expat-share", String(EXPAT_SHARE), "--apply"]);
      // The volume phase produces the 12-month payroll history itself (after the exits are known), so the 6-month pass only runs without it.
      if (SKIP_VOLUME) run("payroll history (calculate, approve, finalise and post through the payroll services; needs the payroll and finance users)", ["tsx", "--conditions=react-server", "scripts/demo/seed-payroll-history.ts", "--tenant", SLUG, "--owner-email", OWNER_EMAIL, "--apply"]);
      run("member preferences (through the preferences service)", ["tsx", "--conditions=react-server", "scripts/demo/seed-member-preferences.ts", "--tenant", SLUG, "--apply"]);
      run("compliance alert scan", ["tsx", "--conditions=react-server", "scripts/demo/demo-data.ts", "--scan-alerts", SLUG]);
      return "";
    });
    await phase(4, "derived rows and dashboards", async () => {
      const outcome = await tenantTx(pool, id, true, (db) => fillEmptyTables(db, id));
      let dash = "n/a";
      try { dash = String((await pool.query<{ n: number }>("select dash_refresh_dirty(interval '0') n")).rows[0]?.n ?? 0); } catch { /* refresh function not installed */ }
      return `${outcome.map((o) => `${o.section} +${o.inserted}${o.error ? ` (failed: ${o.error})` : ""}`).join(", ")}; dashboards refreshed ${dash}`;
    });
    await phase(5, "volume (12 months of attendance, leave, payroll, exits, hiring, performance, communication)", async () => {
      run("volume phase", ["tsx", "--conditions=react-server", "scripts/demo/seed-volume.ts", "--tenant", SLUG, "--apply", ...(has("i-know") ? ["--i-know"] : []), "--email-domain", DOMAIN]);
      return "";
    });
    await phase(6, "knowledge sync", async () => {
      if (!hasKnowledge) return "not installed, skipped";
      const { syncKnowledge, createPgDb } = await import("../../src/server/ai/nucleus/knowledge-sync");
      const knowledgeDb = createPgDb(url);
      try { const r = await syncKnowledge({ scope: "all" }, { db: knowledgeDb }); return `${r.upserted} row(s)`; }
      catch (error) { return `skipped (${error instanceof Error ? error.message.replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>") : "error"})`; }
      finally { await knowledgeDb.close(); }
    });
    await phase(7, "verification and coverage", async () => {
      const failures = await verify(pool, id, SLUG, HEADCOUNT, OWNER_EMAIL, LINK);
      await coverage(pool, id);
      if (failures.length) throw new Error(`Verification failed:\n- ${failures.join("\n- ")}`);
      return "all checks passed";
    });
    console.info(`\nFinished in ${Math.round((Date.now() - started) / 1000)}s.`);
  } finally {
    await pool.end();
  }
}

/** Seeds every default company, one after the other, each as its own idempotent run of this script (first-time setup calls this). */
export function seedDefaultCompanies(extraArgs: readonly string[] = ["--yes"]): void {
  for (const company of DEFAULT_COMPANIES) {
    run(`default company ${company.key}`, ["tsx", "--conditions=react-server", "scripts/setup/seed-company.ts", "--default", company.key, ...extraArgs]);
  }
}

const redact = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>");
if (process.argv[1]?.endsWith("seed-company.ts")) {
  (has("all-defaults") ? Promise.resolve().then(() => seedDefaultCompanies(argv.filter((a) => a !== "--all-defaults"))) : main()).catch((error: unknown) => {
    console.error(redact(error));
    process.exit(1);
  });
}
