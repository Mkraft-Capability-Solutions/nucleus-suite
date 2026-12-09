/**
 * Read-only payslip integrity audit: payslips whose own period differs from their payroll run's period, payslips with no
 * net pay, statuses in use, and how many have a generated PDF document.
 *
 *   npx tsx scripts/audit/payslip-integrity.ts
 */
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  try {
    const cols = await pool.query("select column_name from information_schema.columns where table_name = 'payslips' order by ordinal_position");
    console.info("columns:", cols.rows.map((r) => r.column_name).join(", "));
    const q = await pool.query(`
      select t.slug, p.record_status, count(*)::int as n,
             count(*) filter (where p.attributes->>'period' is distinct from r.period)::int as period_mismatch,
             count(*) filter (where p.attributes->>'period' is null)::int as no_period,
             count(*) filter (where p.attributes->'totals'->>'net_minor' is null)::int as no_net,
             count(*) filter (where p.document_id is null)::int as no_pdf,
             count(*) filter (where p.attributes->>'source' = 'volume_seed')::int as volume_seed,
             count(*) filter (where (p.attributes->>'demo')::boolean)::int as demo
        from payslips p
        join tenants t on t.id = p.tenant_id
        left join payroll_run_employees e on e.id = p.payroll_run_employee_id and e.tenant_id = p.tenant_id
        left join payroll_runs r on r.id = e.payroll_run_id and r.tenant_id = p.tenant_id
       group by 1, 2 order by 1, 2`);
    console.table(q.rows);
    const dist = await pool.query(`select t.slug, p.attributes->>'period' as slip_period, r.period as run_period, count(*)::int n
        from payslips p join tenants t on t.id = p.tenant_id
        join payroll_run_employees e on e.id = p.payroll_run_employee_id join payroll_runs r on r.id = e.payroll_run_id
       where p.attributes->>'period' is distinct from r.period group by 1,2,3 order by 1,2 limit 40`);
    console.table(dist.rows);
    const sample = await pool.query(`select p.attributes - 'totals' as attrs, p.attributes->'totals' as totals, d.attributes as doc, (select count(*)::int from document_versions v where v.document_id = d.id) as versions, r.period as run_period
        from payslips p join tenants t on t.id = p.tenant_id and t.slug = 'nucleus-hrms' left join documents d on d.id = p.document_id
        join payroll_run_employees e on e.id = p.payroll_run_employee_id join payroll_runs r on r.id = e.payroll_run_id order by (p.attributes->>'demo') nulls first limit 1`);
    console.dir(sample.rows, { depth: 4 });
    const fks = await pool.query(`select conrelid::regclass::text as tbl, conname from pg_constraint where confrelid = 'payslips'::regclass and contype = 'f'`);
    console.table(fks.rows);
  } finally { await pool.end(); }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The audit failed.");
  process.exitCode = 1;
});
