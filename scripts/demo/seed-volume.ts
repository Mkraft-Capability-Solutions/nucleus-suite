/**
 * Volume phase of the company generator: turns the thin demo company into 12 months of operating history.
 *
 *   npx tsx --conditions=react-server scripts/demo/seed-volume.ts --tenant nucleus-suite --apply [--only a,b] [--seed-note]
 *   (normally run as phase 5 of `npm run seed:company`; `npm run seed:company -- --volume-only --yes` runs only this phase)
 *
 * Sections (run in this order, each idempotent and resumable, each committed separately):
 *   members, exits, leave, attendance, payroll, hiring, performance, comms, finish
 * Idempotency: row ids are derived from natural keys and every random decision is a function of the key and SEED, so a second
 * run proposes identical rows and inserts nothing (`on conflict do nothing` / `where not exists`). Payroll goes through the real
 * payroll services (create, calculate, approve, finalize, post) and continues from each month's current status.
 * Writes through the owner connection (MIGRATION_DATABASE_URL) with app.tenant_id set per transaction. Dry run without --apply.
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { describeFresh } from "../../src/server/setup/fresh-database";
import { COMPANY_DEFAULTS, targetProblem } from "../../src/server/setup/seed-company";
import { addMonths, knob, monthOf, monthStart, type Ctx } from "./volume/core";
import { attendance } from "./volume/attendance";
import { comms } from "./volume/comms";
import { finish } from "./volume/finish";
import { hiring } from "./volume/hiring";
import { leave } from "./volume/leave";
import { payroll } from "./volume/payroll";
import { exits, memberships } from "./volume/people";
import { performance } from "./volume/performance";
import { registers } from "./volume/registers";
import { workflows } from "./volume/workflows";
import { gaps } from "./volume/gaps";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const has = (name: string) => argv.includes(`--${name}`);

/** Calendar months of history generated. */
export const DEFAULT_HISTORY_MONTHS = 12;
const HISTORY_MONTHS = knob("HISTORY_MONTHS", DEFAULT_HISTORY_MONTHS);
/** Quarters of exits (the current quarter counts as one). */
export const DEFAULT_ATTRITION_QUARTERS = 5;
const ATTRITION_QUARTERS = knob("ATTRITION_QUARTERS", DEFAULT_ATTRITION_QUARTERS);
const QUARTER_MONTHS = 3;

export const SECTION_ORDER = ["members", "exits", "leave", "attendance", "payroll", "hiring", "performance", "comms", "registers", "workflows", "gaps", "finish"] as const;
export type SectionName = (typeof SECTION_ORDER)[number];

/** Tables whose row counts are reported before and after (the owner-visible volume targets). */
export const REPORT_TABLES = [
  "attendance_days", "attendance_punches", "vp_attendance_results", "attendance_regularizations", "attendance_exceptions",
  "leave_requests", "leave_request_days", "leave_approvals", "leave_ledger_entries", "leave_balances",
  "payroll_runs", "payroll_run_employees", "payroll_lines", "payroll_calculations", "payslips", "payroll_approvals", "payroll_exports", "vp_gl_batches",
  "offboarding_cases", "exit_interviews", "full_final_settlements", "fnf_settlements", "clearance_items",
  "requisitions", "job_requisitions", "candidates", "applications", "application_stage_history",
  "review_cycles", "review_participants", "review_responses", "performance_reviews", "goal_cycles", "objectives", "key_results",
  "memberships", "membership_roles", "notifications", "announcements", "feed_posts", "feed_audiences", "compliance_alerts",
] as const;

const RUNNERS: Record<SectionName, (ctx: Ctx) => Promise<string>> = { members: memberships, exits, leave, attendance, payroll, hiring, performance, comms, registers, workflows, gaps, finish };

async function buildContext(pool: Pool, slug: string): Promise<Ctx> {
  const t = (await pool.query<{ id: string; tz: string | null }>(
    `select t.id::text, coalesce(s.timezone, t.timezone, $2) tz from tenants t left join tenant_settings s on s.tenant_id = t.id where t.slug = $1`, [slug, COMPANY_DEFAULTS.timezone])).rows[0];
  if (!t) throw new Error(`Company ${slug} does not exist.`);
  const today = (await pool.query<{ d: string }>(`select to_char((now() at time zone $1)::date, 'YYYY-MM-DD') d`, [t.tz])).rows[0]!.d;
  const month = monthOf(today);
  const months = Array.from({ length: HISTORY_MONTHS }, (_, i) => monthOf(addMonths(monthStart(month), i - (HISTORY_MONTHS - 1))));
  const quarterStartOf = (iso: string) => `${iso.slice(0, 5)}${String(Math.floor((Number(iso.slice(5, 7)) - 1) / QUARTER_MONTHS) * QUARTER_MONTHS + 1).padStart(2, "0")}-01`;
  const currentQuarter = quarterStartOf(today);
  const quarters = Array.from({ length: ATTRITION_QUARTERS }, (_, i) => {
    const start = addMonths(currentQuarter, -(ATTRITION_QUARTERS - 1 - i) * QUARTER_MONTHS);
    return { start, end: i === ATTRITION_QUARTERS - 1 ? today : addMonths(start, QUARTER_MONTHS) };
  });
  return {
    pool, tenantId: t.id, slug, today, windowStart: monthStart(months[0]!), attritionStart: quarters[0]!.start, quarters, timezone: t.tz!,
    emailDomain: (flag("email-domain") ?? COMPANY_DEFAULTS.emailDomain).toLowerCase(), months, grantFunctionalRoles: has("grant-functional-roles"), log: (m) => console.info(`  ${m}`),
  };
}

export async function counts(pool: Pool, tenantId: string): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of REPORT_TABLES) {
    const exists = (await pool.query<{ r: string | null }>("select to_regclass($1) r", [`public.${table}`])).rows[0]!.r;
    out[table] = exists ? (await pool.query<{ n: number }>(`select count(*)::int n from "${table}" where tenant_id::text = $1`, [tenantId])).rows[0]!.n : -1;
  }
  return out;
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  const slug = flag("tenant");
  if (!url || !slug) throw new Error("MIGRATION_DATABASE_URL and --tenant are required.");
  const problem = targetProblem(url, process.env, has("i-know"));
  const target = describeFresh(url);
  console.info(`Target database: host=${target.host} database=${target.database}`);
  if (problem) throw new Error(problem);
  const only = flag("only")?.split(",").map((s) => s.trim());
  const sections = SECTION_ORDER.filter((s) => !only || only.includes(s));
  const pool = new Pool({ connectionString: url, max: 4, connectionTimeoutMillis: 15_000, idleTimeoutMillis: 30_000, keepAlive: true });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  try {
    const ctx = await buildContext(pool, slug);
    console.info(`Volume phase for ${slug}: window ${ctx.windowStart} .. ${ctx.today}; attrition window from ${ctx.attritionStart}; sections ${sections.join(", ")}`);
    const before = await counts(pool, ctx.tenantId);
    if (!has("apply")) { console.info("Dry run: pass --apply to write. Current counts:", JSON.stringify(before)); return; }
    const started = Date.now();
    for (const name of sections) {
      const t0 = Date.now();
      console.info(`[${name}] ...`);
      const detail = await RUNNERS[name](ctx);
      console.info(`[${name}] done in ${Math.round((Date.now() - t0) / 1000)}s: ${detail}`);
    }
    const after = await counts(pool, ctx.tenantId);
    console.info("\ntable                         before     after");
    for (const table of REPORT_TABLES) console.info(`${table.padEnd(28)} ${String(before[table]).padStart(7)} ${String(after[table]).padStart(9)}`);
    console.info(`\nVolume phase finished in ${Math.round((Date.now() - started) / 1000)}s.`);
  } finally {
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("seed-volume.ts")) {
  main().catch((error: unknown) => {
    console.error((error instanceof Error ? error.message : String(error)).replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>"));
    process.exit(1);
  });
}
