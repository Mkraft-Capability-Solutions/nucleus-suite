import "server-only";
import { tenantLogoPath } from "@/server/documents/tenant-logo";

import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";
import { departmentNameSql, locationNameSql } from "@/server/organization/org-labels";
import { listComponents, type CalculationMethod } from "./components";
import { getPayslipDetail, type PayslipDetail, type PayslipLine } from "./payslips";
import { declaredRegime, TAX_DECLARATION_RESOURCE, type TaxRegime } from "./tax";

/** One printed ledger line: the payslip line plus how its pay component is calculated (for the line note). */
export type PayslipDocumentLine = Pick<PayslipLine, "code" | "label" | "amountMinor"> & {
  method: CalculationMethod | null;
  percentageOf: string | null;
  percentageValue: number | null;
};

/**
 * Everything the printable payslip (design/nucleus_payslip_ui_sample_E0001.html) shows, from the database only.
 * A value the system does not record is `null` and the document says "not available" — nothing is inferred.
 */
export type PayslipDocument = {
  id: string;
  version: number;
  displayCode: string;
  period: string;
  currency: string;
  state: PayslipDetail["state"];
  generatedAt: string | null;
  employer: { name: string; location: string | null; logoUrl?: string | null };
  employee: { code: string; name: string; department: string | null; designation: string | null };
  payDate: string | null;
  paidDays: number | null;
  lopDays: number | null;
  taxRegime: TaxRegime | null;
  financialYear: string;
  paymentMode: "bank_transfer" | null;
  earnings: PayslipDocumentLine[];
  deductions: PayslipDocumentLine[];
  grossMinor: number;
  deductionsMinor: number;
  netMinor: number;
};

/** Indian financial year (April–March) that contains the payroll period `YYYY-MM`, written `YYYY-YY`. */
export function financialYearOf(period: string): string {
  const [yearText, monthText] = period.split("-");
  const year = Number(yearText);
  const start = Number(monthText) >= 4 ? year : year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

type HeaderRow = {
  tenant_name: string | null;
  logo_path: string | null;
  tenant_slug?: string | null;
  legal_name: string | null;
  location_name: string | null;
  department_name: string | null;
  designation: string | null;
  pay_date: string | null;
  run_attributes: Record<string, unknown> | null;
  declaration: Record<string, unknown> | null;
  has_disbursement: boolean;
  has_bank_account: boolean;
};

/**
 * Printable payslip for one payslip id. Scope is enforced by `getPayslipDetail` (payroll.read sees the tenant,
 * everyone else only their own; another employee's payslip answers 404) before any header data is read.
 */
export async function getPayslipDocument(access: Access, payslipId: string): Promise<PayslipDocument> {
  const detail = await getPayslipDetail(access, payslipId);
  const financialYear = financialYearOf(detail.period);
  const [[rows], components] = await Promise.all([
    tenantTx(access, [
      sqlClient`
        select t.name as tenant_name,
               t.slug as tenant_slug, (select nullif(ts.settings->'branding'->>'logoLight', '') from tenant_settings ts where ts.tenant_id = t.id) as logo_path,
               coalesce(
                 (select le.legal_name from legal_entities le where le.tenant_id = t.id and le.id = emp.legal_entity_id),
                 (select le.legal_name from legal_entities le join employments em on em.legal_entity_id = le.id and em.tenant_id = le.tenant_id
                    where le.tenant_id = t.id and em.employee_id = emp.id order by em.created_at desc limit 1),
                 (select le.legal_name from legal_entities le where le.tenant_id = t.id and le.status = 'active' order by le.created_at desc limit 1)
               ) as legal_name,
               ${sqlClient.unsafe(locationNameSql("emp"))} as location_name,
               ${sqlClient.unsafe(departmentNameSql("emp"))} as department_name,
               emp.designation,
               (r.attributes->>'pay_date') as pay_date,
               e.attributes as run_attributes,
               (select d.data from hrms_operation_records d
                  where d.tenant_id = e.tenant_id and d.resource = ${TAX_DECLARATION_RESOURCE}
                    and d.employee_id = e.employee_id and d.data->>'financialYear' = ${financialYear}
                  order by d.created_at desc limit 1) as declaration,
               exists (select 1 from disbursement_items di
                  where di.tenant_id = e.tenant_id and di.payroll_run_employee_id = e.id) as has_disbursement,
               (emp.bank_account_no is not null and emp.bank_ifsc is not null) as has_bank_account
        from payroll_run_employees e
        join payroll_runs r on r.id = e.payroll_run_id and r.tenant_id = e.tenant_id
        join tenants t on t.id = e.tenant_id
        left join employees emp on emp.id = e.employee_id and emp.tenant_id = e.tenant_id
        where e.tenant_id = ${access.tenantId} and e.id = ${detail.runEmployeeId}
        limit 1
      `,
    ]),
    listComponents(access),
  ]);
  const header = (rows as HeaderRow[])[0];
  const byCode = new Map(components.map((component) => [component.code, component]));
  const toLine = (line: PayslipLine): PayslipDocumentLine => {
    const component = byCode.get(line.code);
    return {
      code: line.code,
      label: line.label,
      amountMinor: line.amountMinor,
      method: component?.calculationMethod ?? null,
      percentageOf: component?.percentageOf ?? null,
      percentageValue: component?.percentageValue ?? null,
    };
  };
  const runAttributes = header?.run_attributes ?? {};
  return {
    id: detail.id,
    version: detail.version,
    displayCode: detail.displayCode,
    period: detail.period,
    currency: detail.currency,
    state: detail.state,
    generatedAt: detail.generatedAt,
    employer: { name: header?.legal_name ?? header?.tenant_name ?? "", location: header?.location_name ?? null, logoUrl: tenantLogoPath(header?.logo_path, header?.tenant_slug) },
    employee: {
      code: detail.employeeCode,
      name: detail.employeeName,
      department: header?.department_name ?? null,
      designation: header?.designation ?? null,
    },
    payDate: header?.pay_date ?? null,
    paidDays: numberOrNull(runAttributes.paid_days ?? runAttributes.payable_days),
    lopDays: numberOrNull(runAttributes.lop_days),
    taxRegime: header?.declaration ? declaredRegime(header.declaration) : null,
    financialYear,
    paymentMode: header?.has_disbursement || header?.has_bank_account ? "bank_transfer" : null,
    earnings: detail.lines.earnings.map(toLine),
    deductions: detail.lines.deductions.map(toLine),
    grossMinor: detail.lines.earningsMinor,
    deductionsMinor: detail.lines.deductionsMinor,
    netMinor: detail.lines.netMinor,
  };
}
