/**
 * Removes exact duplicate employee rows from one payroll run (owner-approved data repair, 2026-11-29).
 *
 *   npx tsx scripts/admin/fix-duplicate-payroll-run.ts --tenant <slug> --period YYYY-MM            dry run (counts only)
 *   npx tsx scripts/admin/fix-duplicate-payroll-run.ts --tenant <slug> --period YYYY-MM --apply    writes
 *
 * Background: two seed processes ran concurrently and wrote every employee of run 2025-11 twice (346 rows for 173
 * employees, identical content). The payroll engine has no reversal run yet, and the duplicates are not filtered by
 * record_status anywhere, so the second copy of each employee (and its payslip, lines and calculations) is removed.
 *
 * Safety: one transaction; the copy kept is the earliest row per employee; it refuses (and writes nothing) when a
 * duplicate is referenced by a disbursement, an anomaly, a loan transaction, an export line or a statutory return
 * line; the run itself, its totals source rows for the kept employees and every other run are untouched. An
 * audit_events row records the repair. Needs MIGRATION_DATABASE_URL (owner role). Prints counts only.
 */
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const args = process.argv.slice(2);
const flag = (name: string) => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : undefined; };
const apply = args.includes("--apply");

async function count(client: PoolClient, sql: string, values: unknown[]): Promise<number> {
  return Number((await client.query<{ n: string }>(sql, values)).rows[0]?.n ?? 0);
}

async function main(): Promise<void> {
  const slug = flag("tenant");
  const period = flag("period");
  if (!slug || !period || !/^\d{4}-\d{2}$/.test(period)) throw new Error("Pass --tenant <slug> --period YYYY-MM [--apply].");
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required (owner role).");
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 15_000 });
  const client = await pool.connect();
  try {
    await client.query("begin");
    const tenant = (await client.query<{ id: string }>("select id from tenants where slug = $1", [slug])).rows[0];
    if (!tenant) throw new Error(`No company with slug ${slug}.`);
    const run = (await client.query<{ id: string; status: string }>("select id, status from payroll_runs where tenant_id = $1 and period = $2 and scope = 'regular'", [tenant.id, period])).rows[0];
    if (!run) throw new Error(`No regular payroll run for ${period}.`);
    await client.query(`create temp table dup_pre on commit drop as
      select id from (select id, row_number() over (partition by employee_id order by created_at, id) as n
        from payroll_run_employees where tenant_id = $1 and payroll_run_id = $2) ranked where n > 1`, [tenant.id, run.id]);
    const duplicates = await count(client, "select count(*) n from dup_pre", []);
    const total = await count(client, "select count(*) n from payroll_run_employees where payroll_run_id = $1", [run.id]);
    const people = await count(client, "select count(distinct employee_id) n from payroll_run_employees where payroll_run_id = $1", [run.id]);
    console.info(`${slug} ${period} run (${run.status}): ${total} employee rows for ${people} employees; duplicates ${duplicates}`);
    if (duplicates === 0) { await client.query("rollback"); console.info("Nothing to repair."); return; }

    const blockers: Array<[string, string]> = [
      ["disbursement items", "select count(*) n from disbursement_items where payroll_run_employee_id in (select id from dup_pre)"],
      ["payroll anomalies", "select count(*) n from payroll_anomalies where payroll_run_employee_id in (select id from dup_pre)"],
      ["loan transactions", "select count(*) n from loan_transactions where payroll_line_id in (select id from payroll_lines where payroll_run_employee_id in (select id from dup_pre))"],
      ["export lines", "select count(*) n from payroll_export_lines where payroll_line_id in (select id from payroll_lines where payroll_run_employee_id in (select id from dup_pre))"],
      ["statutory return lines", "select count(*) n from statutory_return_lines where payroll_line_id in (select id from payroll_lines where payroll_run_employee_id in (select id from dup_pre))"],
    ];
    for (const [label, sql] of blockers) {
      const n = await count(client, sql, []);
      if (n > 0) throw new Error(`Refused: ${n} ${label} reference the duplicate rows; nothing was changed.`);
    }

    const deleted: Record<string, number> = {};
    const exec = async (label: string, sql: string) => { deleted[label] = (deleted[label] ?? 0) + ((await client.query(sql)).rowCount ?? 0); };
    await exec("payslips", "delete from payslips where payroll_run_employee_id in (select id from dup_pre)");
    // Self-referencing rows first (RESTRICT is checked per row), then the rest.
    await exec("payroll_calculations", "delete from payroll_calculations where payroll_run_employee_id in (select id from dup_pre) and parent_calculation_id is not null");
    await exec("payroll_calculations", "delete from payroll_calculations where payroll_run_employee_id in (select id from dup_pre)");
    await exec("payroll_lines", "delete from payroll_lines where payroll_run_employee_id in (select id from dup_pre) and reverses_line_id is not null");
    await exec("payroll_lines", "delete from payroll_lines where payroll_run_employee_id in (select id from dup_pre)");
    await exec("payroll_run_employees", "delete from payroll_run_employees where id in (select id from dup_pre)");
    // The kept employee rows can also carry more than one payslip: keep the earliest payslip per employee row.
    deleted["payslips (extra on kept rows)"] = (await client.query(
      `delete from payslips where id in (select id from (select p.id, row_number() over (partition by p.payroll_run_employee_id order by p.created_at, p.id) as n
         from payslips p join payroll_run_employees e on e.id = p.payroll_run_employee_id where e.payroll_run_id = $1) ranked where n > 1)`, [run.id])).rowCount ?? 0;
    await client.query(
      `insert into audit_events (tenant_id, action, entity_type, entity_id, reason, correlation_id, before, after)
       values ($1, 'payroll.run.duplicate_rows_removed', 'payroll_run', $2, $3, gen_random_uuid(), $4::jsonb, $5::jsonb)`,
      [tenant.id, run.id, "Owner-approved repair: duplicate employee rows from concurrent seed runs",
        JSON.stringify({ period, employeeRows: total, employees: people }), JSON.stringify({ removed: deleted })],
    );
    const after = await count(client, "select count(*) n from payroll_run_employees where payroll_run_id = $1", [run.id]);
    const slips = await count(client, "select count(*) n from payslips p join payroll_run_employees e on e.id = p.payroll_run_employee_id where e.payroll_run_id = $1", [run.id]);
    console.info(`removed: ${JSON.stringify(deleted)}; employee rows now ${after} for ${people} employees; payslips now ${slips}`);
    if (apply) { await client.query("commit"); console.info("Applied."); }
    else { await client.query("rollback"); console.info("Dry run: rolled back. Re-run with --apply."); }
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The repair failed.");
  process.exitCode = 1;
});
