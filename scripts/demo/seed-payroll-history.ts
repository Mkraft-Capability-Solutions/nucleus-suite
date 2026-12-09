/**
 * Payroll history for one company through the real payroll services, so every payroll table is filled by the same engine the screens use:
 * create -> calculate (maker) -> approve (checker) -> finalize (maker, distinct from the approver) -> post the GL journal (checker).
 *
 * The maker is the company's payroll-admin user (payroll@<domain>) and the checker its finance-approver (finance@<domain>); both are real
 * users provisioned by the RBAC bootstrap and are looked up, never created here. Without a distinct checker the runs stay calculated and the
 * report says so: nobody approves on anyone's behalf. The latest month is left calculated so the approval screen has a live item.
 * Idempotent: a month that already has a regular run continues from its current status; statuses only move forward.
 *
 *   npx tsx --conditions=react-server scripts/demo/seed-payroll-history.ts --tenant nucleus-hrms --owner-email superadmin@nucleus.com --months 6 --apply
 *   flags: --maker-email payroll@x --checker-email finance@x --approve-all (also approve the latest month)
 */
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { Pool } from "pg";
import { payrollActors } from "./member-access";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const DEFAULT_MONTHS = 6;
const MAKER_LOCAL_PART = "payroll";
const CHECKER_LOCAL_PART = "finance";

const monthsBack = (count: number): string[] => {
  const now = new Date();
  return Array.from({ length: count }, (_, i) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (count - 1 - i), 1));
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
  });
};

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  const slug = flag("tenant");
  const ownerEmail = flag("owner-email")?.toLowerCase();
  if (!url || !slug) throw new Error("MIGRATION_DATABASE_URL and --tenant are required.");
  if (!argv.includes("--apply")) { console.info("Dry run: pass --apply to create payroll runs."); return; }
  const pool = new Pool({ connectionString: url, max: 1 });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  try {
    const actors = await payrollActors(pool, slug, { maker: flag("maker-email")?.split("@")[0] ?? MAKER_LOCAL_PART, checker: flag("checker-email")?.split("@")[0] ?? CHECKER_LOCAL_PART, fallbackMaker: ownerEmail });
    if (!actors.maker) throw new Error("No payroll maker: no active member holds payroll.run (provision a payroll user or pass --owner-email).");
    const maker = actors.maker.access;
    const checker = actors.checker?.access ?? null;
    console.info(`Payroll maker: ${actors.maker.email}; checker: ${actors.checker ? actors.checker.email : "none (runs stay calculated: no distinct member holds payroll.run and payroll.accounting.write)"}`);
    const { createRun, calculateRun, approveRun, finalizeRun } = await import("../../src/server/payroll/service");
    const { postJournal } = await import("../../src/server/payroll/gl");
    const months = monthsBack(Number(flag("months") ?? DEFAULT_MONTHS));
    const latest = months[months.length - 1];
    for (const period of months) {
      const requestId = randomUUID();
      let run = (await pool.query<{ id: string; status: string }>("select id::text, status from payroll_runs where tenant_id = $1 and period = $2 and scope = 'regular'", [maker.tenantId, period])).rows[0];
      if (!run) {
        const created = await createRun(maker, { period, runType: "regular" }, requestId) as { id?: string; run?: { id: string } };
        const id = created.id ?? created.run?.id;
        if (!id) throw new Error(`Payroll run for ${period} was not created.`);
        run = { id, status: "draft" };
      }
      if (run.status === "draft") { await calculateRun(maker, run.id, undefined, requestId); run.status = "calculated"; }
      const approve = checker && (period !== latest || argv.includes("--approve-all"));
      if (approve && run.status === "calculated") { await approveRun(checker, run.id, requestId); run.status = "approved"; }
      if (approve && run.status === "approved") { await finalizeRun(maker, run.id, requestId); run.status = "finalized"; }
      let journal = "";
      if (approve && run.status === "finalized") {
        try { const posted = await postJournal(checker, run.id, requestId); journal = `; journal ${posted.posted.map((p) => p.action).join(",") || "none"}`; }
        catch (error) { journal = `; journal not posted (${error instanceof Error ? error.message : "error"})`; }
      }
      console.info(`Payroll ${period}: ${run.status}${journal}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => { console.error(error instanceof Error ? error.message : String(error)); process.exit(1); });
