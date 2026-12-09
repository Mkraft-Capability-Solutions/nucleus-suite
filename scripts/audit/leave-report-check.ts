/**
 * Read-only check of the leave report aggregation (src/server/modules/leave-ops/report.ts) per company: prints the
 * monthly approved / pending / rejected days the dashboard chart shows, plus any status the buckets do not cover.
 *
 *   npx tsx scripts/audit/leave-report-check.ts [--months 6]
 */
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const at = argv.indexOf("--months");
const months = at >= 0 ? Number(argv[at + 1]) : 6;

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  try {
    const statuses = await pool.query<{ status: string; n: number }>("select status, count(*)::int as n from leave_requests group by 1 order by 2 desc");
    console.info("statuses:", statuses.rows.map((r) => `${r.status}=${r.n}`).join(", "));
    const rows = await pool.query<{ slug: string; month: string; approved: string; pending: string; rejected: string; requests: number }>(`
      select t.slug, to_char(r.starts_on, 'YYYY-MM') as month,
             sum(r.requested_days) filter (where r.status = 'approved') as approved,
             sum(r.requested_days) filter (where r.status like 'pending%') as pending,
             sum(r.requested_days) filter (where r.status in ('rejected', 'cancelled', 'withdrawn')) as rejected,
             count(*)::int as requests
        from leave_requests r join tenants t on t.id = r.tenant_id
       where r.starts_on >= date_trunc('month', current_date) - make_interval(months => $1::int - 1)
       group by 1, 2 order by 1, 2`, [months]);
    for (const r of rows.rows) console.info(`${r.slug.padEnd(22)} ${r.month}  approved ${r.approved ?? 0}  pending ${r.pending ?? 0}  rejected ${r.rejected ?? 0}  requests ${r.requests}`);
  } finally { await pool.end(); }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The check failed.");
  process.exitCode = 1;
});
