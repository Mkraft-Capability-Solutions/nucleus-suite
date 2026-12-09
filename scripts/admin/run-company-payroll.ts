/**
 * Runs one regular payroll month for one company through the real payroll services (create → calculate → approve → finalize), so
 * payslips, lines and calculations come from the same engine the screens use. Used for the workbook companies, whose rows are loaded
 * as given (salary structures, attendance) without the 12-month volume generator.
 *
 *   npx tsx --conditions=react-server scripts/admin/run-company-payroll.ts --tenant <slug> --period YYYY-MM              plan only
 *   npx tsx --conditions=react-server scripts/admin/run-company-payroll.ts --tenant <slug> --period YYYY-MM --apply      runs
 *   add --finalize to approve and finalize (needs a checker distinct from the maker); otherwise the run stays calculated.
 *
 * Maker and checker are existing members chosen by permission (never created here). The service calls commit on their own, so
 * without --apply nothing is called. Needs MIGRATION_DATABASE_URL (member lookup) and the app's own database settings. Prints counts.
 */
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { Pool } from "pg";
import { payrollActors } from "../demo/member-access";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const args = process.argv.slice(2);
const flag = (name: string) => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : undefined; };
const has = (name: string) => args.includes(`--${name}`);
const MAKER_LOCAL_PART = "payroll";
const CHECKER_LOCAL_PART = "finance";

async function main(): Promise<void> {
  const slug = flag("tenant");
  const period = flag("period");
  if (!slug || !period || !/^\d{4}-\d{2}$/.test(period)) throw new Error("Pass --tenant <slug> --period YYYY-MM [--apply] [--finalize].");
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 2, keepAlive: true });
  pool.on("error", (error) => console.warn(`  database connection dropped (${(error as { code?: string }).code ?? error.message})`));
  try {
    const tenant = (await pool.query<{ id: string }>("select id::text from tenants where slug = $1", [slug])).rows[0];
    if (!tenant) throw new Error(`No company with slug ${slug}.`);
    const actors = await payrollActors(pool, slug, { maker: MAKER_LOCAL_PART, checker: CHECKER_LOCAL_PART });
    if (!actors.maker) throw new Error("No active member holds payroll.run; provision a payroll user first.");
    const finalize = has("finalize") && actors.checker !== null;
    const existing = (await pool.query<{ id: string; status: string }>("select id::text, status from payroll_runs where tenant_id = $1 and period = $2 and scope = 'regular'", [tenant.id, period])).rows[0];
    console.info(`${slug} ${period}: maker ${actors.maker.email}; checker ${actors.checker?.email ?? "none"}; existing run ${existing?.status ?? "none"}; finalize ${finalize}`);
    if (!has("apply")) { console.info("Plan only: re-run with --apply."); return; }

    const { createRun, calculateRun, approveRun, finalizeRun } = await import("../../src/server/payroll/service");
    const requestId = randomUUID();
    let run = existing;
    if (!run) {
      const created = await createRun(actors.maker.access, { period, runType: "regular" }, requestId) as { id?: string; run?: { id: string } };
      const id = created.id ?? created.run?.id;
      if (!id) throw new Error(`The payroll run for ${period} was not created.`);
      run = { id, status: "draft" };
    }
    if (run.status === "draft") { await calculateRun(actors.maker.access, run.id, undefined, requestId); run.status = "calculated"; }
    if (finalize && run.status === "calculated") { await approveRun(actors.checker!.access, run.id, requestId); run.status = "approved"; }
    if (finalize && run.status === "approved") { await finalizeRun(actors.maker.access, run.id, requestId); run.status = "finalized"; }
    const counts = (await pool.query<{ emps: number; slips: number; lines: number }>(
      `select count(distinct e.id)::int emps, count(distinct p.id)::int slips, count(distinct l.id)::int lines
         from payroll_run_employees e left join payslips p on p.payroll_run_employee_id = e.id left join payroll_lines l on l.payroll_run_employee_id = e.id
        where e.payroll_run_id = $1`, [run.id])).rows[0]!;
    console.info(`${slug} ${period}: run ${run.status}; ${counts.emps} employees, ${counts.slips} payslips, ${counts.lines} lines`);
  } finally {
    await pool.end();
  }
}

void main().then(() => process.exit(0)).catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The payroll run failed.");
  process.exit(1);
});
