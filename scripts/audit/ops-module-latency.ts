/**
 * Latency audit for the generic register API: times the exact count + first-page statements the records API runs for every
 * domain register (and one record fetch), against the configured database, read-only.
 *
 *   npx tsx --conditions=react-server scripts/audit/ops-module-latency.ts [--tenant <slug>] [--budget-ms 300] [--page-size 25]
 *
 * Exit code 1 when any register's page exceeds the budget (API p95 budget, rules/NEW_PERFORMANCE.md).
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { DOMAIN_COUNT, DOMAIN_ONE, DOMAIN_PAGE } from "../../src/server/ops-modules/records";
import { DOMAIN_TABLES } from "../../src/server/ops-modules/module-store";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const DEFAULT_BUDGET_MS = 300;
const DEFAULT_PAGE_SIZE = 25;
const positional = (text: string) => { let i = 0; return text.replace(/\?/g, () => `$${++i}`); };

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const budget = Number(flag("budget-ms") ?? DEFAULT_BUDGET_MS);
  const pageSize = Number(flag("page-size") ?? DEFAULT_PAGE_SIZE);
  const pool = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  const slow: string[] = [];
  try {
    const tenant = (await pool.query<{ id: string }>("select id::text from tenants where slug = $1", [flag("tenant") ?? "nucleus-suite"])).rows[0];
    if (!tenant) throw new Error("No such company.");
    // Warm the connection so the first register does not pay the connection set-up.
    await pool.query("select 1");
    const rtt0 = performance.now(); await pool.query("select 1"); const rtt = Math.round(performance.now() - rtt0);
    console.info(`round trip to the database: ${rtt} ms (a list is 2 round trips)`);
    for (const [moduleId, [table]] of Object.entries(DOMAIN_TABLES)) {
      const t0 = performance.now();
      const total = (await pool.query<{ total: number }>(positional(DOMAIN_COUNT(table, moduleId)), [tenant.id, null, null, null])).rows[0]?.total ?? 0;
      const rows = (await pool.query<{ id: string }>(positional(DOMAIN_PAGE(table, moduleId)), [tenant.id, null, null, null, pageSize, 0])).rows;
      const t1 = performance.now();
      if (rows[0]) await pool.query(positional(DOMAIN_ONE(table, moduleId)), [tenant.id, rows[0].id]);
      const t2 = performance.now();
      const ms = Math.round(t1 - t0);
      const line = `${moduleId.padEnd(26)} rows ${String(total).padStart(6)}  list ${String(ms).padStart(5)} ms  record ${String(Math.round(t2 - t1)).padStart(5)} ms`;
      console.info(`${ms > budget ? "SLOW " : "ok   "}${line}`);
      if (ms > budget) slow.push(moduleId);
    }
    // The payroll workspace's payslip list (/api/v1/payslips, src/server/payroll/payslips.ts listPayslips), first page.
    const p0 = performance.now();
    const slips = await pool.query(`select count(*)::int as total from payslips p
        join payroll_run_employees e on e.id = p.payroll_run_employee_id and e.tenant_id = p.tenant_id
        join payroll_runs r on r.id = e.payroll_run_id and r.tenant_id = p.tenant_id where p.tenant_id = $1`, [tenant.id]);
    await pool.query(`select p.id, p.version, p.attributes, p.created_at, e.employee_id, e.attributes as member_attributes, r.id as run_id, r.period, r.scope, r.currency,
             emp.employee_code, emp.first_name, emp.last_name
        from payslips p
        join payroll_run_employees e on e.id = p.payroll_run_employee_id and e.tenant_id = p.tenant_id
        join payroll_runs r on r.id = e.payroll_run_id and r.tenant_id = p.tenant_id
        left join employees emp on emp.id = e.employee_id and emp.tenant_id = p.tenant_id
       where p.tenant_id = $1 order by r.period desc, emp.employee_code nulls last, p.created_at limit ${pageSize} offset 0`, [tenant.id]);
    const pms = Math.round(performance.now() - p0);
    console.info(`${pms > budget ? "SLOW " : "ok   "}${"payroll /api/v1/payslips".padEnd(26)} rows ${String(slips.rows[0]?.total ?? 0).padStart(6)}  list ${String(pms).padStart(5)} ms`);
    if (pms > budget) slow.push("payroll /api/v1/payslips");
  } finally { await pool.end(); }
  console.info(`\n${slow.length} register(s) over ${budget} ms${slow.length ? `: ${slow.join(", ")}` : ""} (round trips to the remote database included)`);
  if (slow.length) process.exitCode = 1;
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The audit failed.");
  process.exitCode = 1;
});
