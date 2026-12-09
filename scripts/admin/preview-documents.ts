/** Renders one payslip and one offer letter per company from real rows to a preview folder (read-only). */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { Pool } from "pg";
import { renderLetterPdf } from "../../src/lib/documents/letter-layout";
import { pdfMoney } from "../../src/lib/documents/payslip-pdf";
import { maskTail, renderBrandedPayslip } from "../../src/lib/documents/payslip-layout";
import { buildCompanyIdentity } from "../../src/server/documents/company-identity";
import { pdfImageFrom } from "../../src/server/documents/logo-image";
import { hrLetterParts, letterDate } from "../../src/server/letters/render";
import { s3Config } from "../../src/server/storage/config";
import { S3FileStore } from "../../src/server/storage/s3-store";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const OUT = "/private/tmp/claude-501/docs-preview";

async function main() {
  mkdirSync(OUT, { recursive: true });
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL, max: 1 });
  const cfg = s3Config();
  const store = cfg ? new S3FileStore(cfg) : null;
  try {
    const tenants = (await pool.query("select t.id::text, t.slug, coalesce(nullif(t.legal_name,''), t.name) as name, coalesce(s.settings,'{}'::jsonb) as settings from tenants t left join tenant_settings s on s.tenant_id = t.id order by t.slug")).rows;
    for (const tenant of tenants) {
      const entity = (await pool.query("select legal_name, attributes from legal_entities where tenant_id = $1::uuid and status = 'active' order by created_at limit 1", [tenant.id])).rows[0] ?? null;
      const key = tenant.settings?.branding?.logoObjectKeyLight as string | undefined;
      let logo = null;
      if (key && store) { const stream = await store.get(key); if (stream) logo = await pdfImageFrom(new Uint8Array(await new Response(stream).arrayBuffer())); }
      const identity = buildCompanyIdentity({ tenantName: tenant.name, settings: tenant.settings, entity, signatory: { name: "Meera Kulkarni", designation: "Head - Human Resources" }, logo });
      const emp = (await pool.query(
        `select e.id, e.first_name, e.last_name, e.employee_code, e.designation, coalesce(dp.attributes->>'name', e.department) as department, coalesce(lc.attributes->>'name', e.location) as location, e.joining_date::text jd, e.bank_name, e.bank_account_no, e.pan_number, e.uan, e.esic_number,
                e.basic_salary_minor, e.currency, e.probation_end_date::text pe, case when r.id is not null then pre.id end as pre_id, r.period, r.currency as rc
         from employees e left join payroll_run_employees pre on pre.employee_id = e.id and pre.tenant_id = e.tenant_id
         left join payroll_runs r on r.id = pre.payroll_run_id and r.status = 'finalized' left join departments dp on dp.tenant_id = e.tenant_id and dp.attributes->>'code' = e.department left join locations lc on lc.tenant_id = e.tenant_id and lc.attributes->>'code' = e.location where e.tenant_id = $1::uuid and e.status = 'active' order by (r.id is null), r.period desc nulls last, e.employee_code limit 1`, [tenant.id])).rows[0];
      if (!emp) { console.log(`${tenant.slug}: no employee`); continue; }
      const lines = emp.pre_id ? (await pool.query(
        `select coalesce(c.attributes->>'payslip_label', c.attributes->>'name', l.attributes->>'code') as label, l.attributes->>'kind' as kind, (l.attributes->>'amount_minor')::bigint as amount
         from payroll_lines l left join pay_components c on c.id = l.pay_component_id where l.payroll_run_employee_id = $1::uuid and (l.attributes->>'amount_minor')::bigint <> 0 order by l.created_at`, [emp.pre_id])).rows : [];
      const map = (kind: string) => lines.filter((l) => l.kind === kind).map((l) => ({ label: String(l.label), amountMinor: Number(l.amount) }));
      const bytes = renderBrandedPayslip({
        identity, period: emp.period ?? "2026-10",
        employee: { name: `${emp.first_name} ${emp.last_name}`, code: emp.employee_code, designation: emp.designation, department: emp.department, location: emp.location, joiningDate: emp.jd, bankName: emp.bank_name, bankAccountMasked: maskTail(emp.bank_account_no), panMasked: maskTail(emp.pan_number), uan: emp.uan, esiNumber: emp.esic_number },
        payDays: null, lopDays: null, currency: emp.rc ?? emp.currency ?? "INR", earnings: map("earning"), deductions: map("deduction"), employerContributions: [],
        totals: { grossMinor: null, deductionsMinor: null, netMinor: null }, generatedAt: new Date().toISOString(), documentRef: "PREVIEW",
      });
      writeFileSync(path.join(OUT, `payslip-${tenant.slug}.pdf`), bytes);
      const issuedOn = new Date().toISOString().slice(0, 10);
      const parts = hrLetterParts({ employee: { first_name: emp.first_name, last_name: emp.last_name, employee_code: emp.employee_code, designation: emp.designation, department: emp.department, location: emp.location, joining_date: emp.jd, basic_salary_minor: emp.basic_salary_minor, currency: emp.currency, probation_end_date: emp.pe }, letterType: "offer", attributes: {}, employerName: identity.legalName, issuedOn, formatMoney: pdfMoney, seed: emp.id });
      const letter = renderLetterPdf({ identity, dateText: letterDate(parts.eventDate) ?? parts.eventDate, generatedOn: letterDate(issuedOn) ?? issuedOn, reference: `OFR/${parts.eventDate.slice(0, 4)}/0001`, addressee: [`${parts.name} (${parts.code})`, parts.designation, parts.department], subject: parts.subject, salutationName: parts.name, body: parts.body.join("\n\n"), signatoryName: null, signatoryDesignation: null });
      writeFileSync(path.join(OUT, `offer-letter-${tenant.slug}.pdf`), letter);
      console.log(`${tenant.slug}: rendered (${lines.length} payroll lines)`);
    }
  } finally { await pool.end(); }
}
main().catch((e) => { console.error((e as Error).message); process.exit(1); });
