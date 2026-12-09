/**
 * Read-only: every login account that exists, with its level, company, role and person, for access testing.
 * Never reads or prints passwords: the report names only the environment variable that holds the shared test password.
 *   npx tsx scripts/audit/login-matrix.ts [--md <path>]
 */
import { config } from "dotenv";
import { writeFileSync } from "node:fs";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const flag = (n: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 ? argv[i + 1] : undefined; };

type Row = { level: string; principal: string; company: string; role: string; name: string; email: string; status: string };

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  try {
    const operators = (await pool.query<{ n: number }>("select count(*)::int n from platform.operators")).rows[0]?.n ?? 0;
    const platform = (await pool.query<Row>(`select case g.role_code when 'platform_owner' then 'L1' when 'super_admin' then 'L2' when 'saas_admin' then 'L3' else '?' end level,
        g.role_code principal, '(platform)' company, g.role_code role, u.name, u.email, 'active' status
        from platform.role_grants g join "user" u on u.id = g.user_id where g.revoked_at is null order by 1, u.email`)).rows;
    const tenant = (await pool.query<Row>(`select 'Tenant' level, 'tenant member' principal, t.name company,
        coalesce(string_agg(distinct r.name, ', '), m.role) role, coalesce(nullif(trim(concat_ws(' ', e.first_name, e.last_name)), ''), u.name) name, u.email, m.status
        from memberships m join tenants t on t.id = m.tenant_id join "user" u on u.id = m.user_id
        left join employees e on e.id = m.employee_id and e.tenant_id = m.tenant_id
        left join membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id and mr.revoked_at is null
        left join roles r on r.id = mr.role_id and r.tenant_id = m.tenant_id
        group by t.name, m.role, e.first_name, e.last_name, u.name, u.email, m.status order by t.name, m.role, u.email`)).rows;
    const rows = [...platform, ...tenant];
    const md = [
      "| Level | Principal | Company | Role | User name | Email | Status |", "|---|---|---|---|---|---|---|",
      `| L0 | platform_admin (break-glass) | all | operator | — | not an app login (${operators} operator record(s)) | — |`,
      ...rows.map((r) => `| ${r.level} | ${r.principal} | ${r.company} | ${r.role} | ${r.name} | ${r.email} | ${r.status} |`),
    ].join("\n");
    const out = flag("md");
    if (out) writeFileSync(out, `${md}\n`); else console.info(md);
    console.info(`${platform.length} platform account(s), ${tenant.length} company login(s).`);
  } finally { await pool.end(); }
}
void main().catch((e: unknown) => { console.error(e instanceof Error && !/postgres(ql)?:\/\//.test(e.message) ? e.message : "failed"); process.exitCode = 1; });
