/**
 * Replaces generic demo labels ("Leave type 3", "Payslip 7") written by seed-fill-gaps with
 * meaningful ones: a domain vocabulary where one exists, otherwise the linked employee and period.
 * Touches only rows marked attributes.demo = true whose name matches "<words> <number>".
 *
 *   npx tsx scripts/demo/rename-generic-demo.ts            # report only
 *   npx tsx scripts/demo/rename-generic-demo.ts --apply    # update
 */
import { config } from "dotenv";
import { Pool } from "pg";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const APPLY = process.argv.includes("--apply");
const VOCAB: Record<string, string[]> = {
  leave_types: ["Earned Leave", "Casual Leave", "Sick Leave", "Maternity Leave", "Paternity Leave", "Compensatory Off", "Bereavement Leave"],
  grades: ["G1 — Associate", "G2 — Senior Associate", "G3 — Specialist", "G4 — Senior Specialist", "G5 — Lead", "G6 — Manager", "G7 — Senior Manager"],
  job_profiles: ["Software Engineer", "Production Supervisor", "HR Business Partner", "Accounts Executive", "Field Technician", "Quality Inspector"],
  loan_products: ["Personal loan", "Vehicle loan", "Housing advance", "Education loan", "Emergency advance"],
  goal_cycles: ["FY 2026-27 goals", "H1 FY27 goals", "H2 FY27 goals", "FY 2025-26 goals", "Q3 FY27 sprint goals"],
  review_cycles: ["Annual review FY 2025-26", "Mid-year review 2026", "Probation reviews Q3", "Quarterly check-in Q2", "Promotion calibration 2026"],
  attendance_policies: ["Standard office attendance", "Plant shift attendance", "Field staff attendance", "Hybrid work attendance", "Night shift attendance"],
  accrual_rules: ["EL monthly accrual 1.5 days", "CL annual credit 8 days", "SL annual credit 10 days", "Comp-off on holiday work", "EL carry-forward cap 45", "Joiner pro-rata accrual"],
  pay_groups: ["Monthly staff payroll"], pay_periods: ["November 2026"], business_units: ["Corporate"], establishments: ["Head office"], locations: ["Head office"], departments: ["Operations"],
  model_configs: ["Assistant — default", "Assistant — HR policy", "Resume screening", "Attrition risk", "Payroll anomaly scan"],
  ai_workflow_definitions: ["Resume screening", "Leave policy Q&A", "Payroll anomaly review", "Attrition risk scan", "Onboarding checklist"],
  candidates: ["Kabir Sethi", "Riya Nanda", "Omkar Patil", "Tanya Bose", "Yusuf Khan"],
  referrals: ["Referral — Backend engineer", "Referral — QA analyst", "Referral — Plant supervisor", "Referral — Field technician", "Referral — Payroll executive"],
  objectives: ["Improve on-time delivery to 95%", "Reduce attrition below 12%", "Close payroll in 3 days", "Raise eNPS by 10 points", "Zero lost-time safety incidents"],
  feed_posts: ["Welcome our new joiners", "Diwali celebrations at the office", "Safety week highlights", "Quarterly town hall recap", "Wellness camp this Friday"],
  helpdesk_tickets: ["Payslip correction request", "Laptop not booting", "Leave balance mismatch", "Address change", "Access card not working"],
  hardware_assets: ["Dell Latitude 7440", "MacBook Air M3", "Lenovo ThinkPad T14", "HP EliteBook 840", "iPhone 15 (corporate)"],
  roster_schedule: ["Week 47 roster", "Week 48 roster", "Week 49 roster", "Week 50 roster", "Week 51 roster"],
  project_workforce: ["Client portal rebuild", "Plant automation phase 2", "Facility rollout — Noida", "Data platform migration", "Mobile app v3"],
  location_master: ["Mumbai HO", "Pune plant", "Bengaluru tech centre", "Gurugram office", "Chennai branch", "Hyderabad branch", "Noida site", "Kolkata branch", "Ahmedabad depot", "Kochi office"],
  statutory_register: ["Form 12 — adult workers", "Form 25 — muster roll", "Form B — wage register", "Form 14 — leave register", "Form 10 — overtime", "PF ECR", "ESI challan", "PT return", "Form 16", "LWF return"],
  custom_field_definitions: ["Blood group", "T-shirt size", "Preferred work location", "Languages spoken", "Hobbies", "Vehicle number", "Emergency medical notes", "Dietary preference", "Laptop preference", "Mentor"],
  compensation_bands: ["Band A", "Band B", "Band C", "Band D", "Band E", "Band F", "Band G", "Band H", "Band I", "Band J", "Band K", "Band L", "Band M"],
  survey_questions: ["I would recommend this company as a place to work", "My manager supports my growth", "I have the tools I need", "I understand my goals", "I feel recognised for my work", "Workload is manageable"],
};

const humanize = (table: string) => table.replace(/_/g, " ").replace(/s$/, "").replace(/^./, (c) => c.toUpperCase());
const MONTH = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric", timeZone: "Asia/Kolkata" });

async function main() {
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  const client = await pool.connect();
  let changed = 0;
  try {
    const tables = (await client.query<{ table_name: string; has_emp: boolean }>(`
      select c.table_name, bool_or(c2.column_name = 'employee_id') as has_emp
        from information_schema.columns c
        join information_schema.columns c2 on c2.table_schema = c.table_schema and c2.table_name = c.table_name
       where c.table_schema = 'public' and c.column_name = 'attributes' and c.data_type = 'jsonb'
         and exists (select 1 from information_schema.columns t where t.table_schema = 'public' and t.table_name = c.table_name and t.column_name = 'tenant_id')
       group by c.table_name`)).rows;
    await client.query("begin");
    for (const { table_name: table, has_emp: hasEmployee } of tables) {
      const rows = (await client.query<{ id: string; tenant_id: string; attributes: Record<string, unknown>; created_at: string | null; employee_name: string | null }>(`
        select t.id::text as id, t.tenant_id::text as tenant_id, t.attributes, (to_jsonb(t)->>'created_at') as created_at,
               ${hasEmployee ? "nullif(trim(coalesce(e.first_name,'') || ' ' || coalesce(e.last_name,'')), '')" : "null"} as employee_name
          from "${table}" t ${hasEmployee ? `left join employees e on e.tenant_id::text = t.tenant_id::text and e.id::text = t.employee_id::text` : ""}
         where t.attributes->>'demo' = 'true' and (t.attributes->>'name') ~ ' [0-9]+$' and (t.attributes->>'name') !~ ' — '
         order by t.tenant_id, (to_jsonb(t)->>'created_at') nulls last, t.id`)).rows;
      if (!rows.length) continue;
      const perTenant = new Map<string, number>();
      for (const row of rows) {
        const index = perTenant.get(row.tenant_id) ?? 0;
        perTenant.set(row.tenant_id, index + 1);
        const vocab = VOCAB[table];
        const when = row.created_at ? MONTH.format(new Date(row.created_at)) : MONTH.format(new Date());
        const label = vocab ? (index < vocab.length ? vocab[index]! : `${vocab[index % vocab.length]} (${Math.floor(index / vocab.length) + 1})`)
          : row.employee_name ? `${humanize(table)} — ${row.employee_name} — ${when}`
          : `${humanize(table)} — ${when} — #${String(index + 1).padStart(3, "0")}`;
        const patch = { name: label, title: label, description: row.employee_name ? `${label}` : label };
        if (APPLY) await client.query(`update "${table}" set attributes = attributes || $3::jsonb where tenant_id::text = $1 and id::text = $2`, [row.tenant_id, row.id, JSON.stringify(patch)]);
        changed++;
      }
      console.info(`${table}: ${rows.length}`);
    }
    await client.query(APPLY ? "commit" : "rollback");
    console.info(`${APPLY ? "Renamed" : "Would rename"} ${changed} rows.`);
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}
main().catch((error: unknown) => { console.error((error as Error).message); process.exitCode = 1; });
