/**
 * Volume phase, payroll: monthly regular runs through the real payroll services (create, calculate, approve, finalize, post the GL
 * journal), so payslips, approvals, calculations and exports are produced by the same engine the screens use. Twelve completed months
 * are finalized; the current month stays calculated as the live approval item (like seed-payroll-history).
 *
 * Employees who left are marked separated only for the months after their last working day (the engine pays active employees), so
 * each historical run contains exactly the people who were on the payroll then. Run timestamps are then moved to the pay date.
 * Maker and checker are the company's payroll-admin and finance-approver members (never created here); without a distinct checker
 * the runs stay calculated and that is reported.
 */
import { randomUUID } from "node:crypto";
import { payrollActors } from "../member-access";
import { addMonths, inTenantTx, monthOf, monthStart, TU, type Ctx } from "./core";
import { applyExitStatus } from "./people";

const MAKER_LOCAL_PART = "payroll";
const CHECKER_LOCAL_PART = "finance";
const FINALIZED_MONTHS = 12;
const PAYSLIP_PUBLISH_DELAY_DAYS = 1;

export async function payroll(ctx: Ctx): Promise<string> {
  const currentMonth = monthOf(ctx.today);
  const finalized = Array.from({ length: FINALIZED_MONTHS }, (_, i) => monthOf(addMonths(monthStart(currentMonth), i - FINALIZED_MONTHS)));
  const periods = [...finalized, currentMonth];
  const actors = await payrollActors(ctx.pool, ctx.slug, { maker: MAKER_LOCAL_PART, checker: CHECKER_LOCAL_PART });
  if (!actors.maker) return "skipped: no active member holds payroll.run (provision a payroll user)";
  const maker = actors.maker.access;
  const checker = actors.checker?.access ?? null;
  ctx.log(`payroll maker ${actors.maker.email}; checker ${actors.checker ? actors.checker.email : "none (runs stay calculated)"}`);
  const { createRun, calculateRun, approveRun, finalizeRun } = await import("../../../src/server/payroll/service");
  const { postJournal } = await import("../../../src/server/payroll/gl");
  const summary: string[] = [];
  let journalBlocked: string | null = null;
  try {
    for (const period of periods) {
      // The employees on the payroll in this month: leavers whose last working day precedes the month are already separated.
      await applyExitStatus(ctx, monthStart(period));
      const requestId = randomUUID();
      let run = (await ctx.pool.query<{ id: string; status: string }>("select id::text, status from payroll_runs where tenant_id = $1 and period = $2 and scope = 'regular'", [ctx.tenantId, period])).rows[0];
      if (!run) {
        const created = await createRun(maker, { period, runType: "regular" }, requestId) as { id?: string; run?: { id: string } };
        const id = created.id ?? created.run?.id;
        if (!id) throw new Error(`Payroll run for ${period} was not created.`);
        run = { id, status: "draft" };
      }
      if (run.status === "draft") { await calculateRun(maker, run.id, undefined, requestId); run.status = "calculated"; }
      const approve = checker !== null && period !== currentMonth;
      if (approve && run.status === "calculated") { await approveRun(checker, run.id, requestId); run.status = "approved"; }
      if (approve && run.status === "approved") { await finalizeRun(maker, run.id, requestId); run.status = "finalized"; }
      let journal = "";
      if (approve && run.status === "finalized" && !journalBlocked) {
        const posted = await ctx.pool.query("select 1 from payroll_exports where tenant_id = $1 and payroll_run_id = $2 limit 1", [ctx.tenantId, run.id]);
        if (!posted.rowCount) {
          try { const r = await postJournal(checker, run.id, requestId); journal = `; journal ${r.posted.map((p) => p.action).join(",") || "none"}`; }
          catch (error) { journalBlocked = error instanceof Error ? error.message : "error"; journal = `; journal not posted (${journalBlocked}); not retried for the other months`; }
        }
      }
      summary.push(`${period}:${run.status}`);
      ctx.log(`${period}: ${run.status}${journal}`);
    }
  } finally {
    await applyExitStatus(ctx, ctx.today);
  }
  await inTenantTx(ctx, (db) => db.query(`
    with runs as (select r.id, r.period, (to_date(r.period || '-01', 'YYYY-MM-DD') + interval '1 month' - interval '1 day')::date pay_date
                    from payroll_runs r where r.tenant_id = ${TU} and r.status = 'finalized' and r.scope = 'regular')
    , u1 as (update payroll_runs r set finalized_at = (runs.pay_date - 2)::timestamp + interval '15 hours', created_at = (runs.pay_date - 7)::timestamp + interval '10 hours', updated_at = (runs.pay_date - 2)::timestamp + interval '15 hours'
              from runs where r.id = runs.id and r.finalized_at::date is distinct from (runs.pay_date - 2) returning r.id)
    , u2 as (update payroll_approvals a set created_at = (runs.pay_date - 3)::timestamp + interval '16 hours', updated_at = (runs.pay_date - 3)::timestamp + interval '16 hours'
              from runs where a.payroll_run_id = runs.id and a.tenant_id = ${TU} returning a.id)
    , u3 as (update payslips p set created_at = (runs.pay_date - 2 + ${PAYSLIP_PUBLISH_DELAY_DAYS})::timestamp + interval '9 hours', updated_at = (runs.pay_date - 2 + ${PAYSLIP_PUBLISH_DELAY_DAYS})::timestamp + interval '9 hours'
              from runs join payroll_run_employees e on e.payroll_run_id = runs.id where p.payroll_run_employee_id = e.id and p.tenant_id = ${TU} returning p.id)
    select (select count(*) from u1) a, (select count(*) from u2) b, (select count(*) from u3) c`, [ctx.tenantId]));
  return summary.join(" ");
}
