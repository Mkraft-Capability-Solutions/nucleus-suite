import "server-only";

import { z } from "zod";
import { sqlClient } from "@/lib/db/index";
import { LETTER_EXAMPLES } from "@/server/modules/letters/letter-examples";
import { MERGE_FIELDS, renderTemplate, validateTemplateMergeFields, type MergeEmployee } from "@/server/modules/letters/merge-fields";
import { saveLetterTemplate } from "@/server/modules/hrms-shared/letters-service";
import { renderLetterPdf } from "@/lib/documents/letter-layout";
import { loadCompanyIdentity } from "@/server/documents/company-identity";
import { letterDate } from "@/server/letters/render";
import { enforce, tenantTx, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";

/**
 * The HR letters workbench: every template (the tenant's own plus the built-in
 * examples not yet adopted), every issued letter as it was sent, and a renderer
 * that fills any text - saved or still being edited - for one employee.
 */

export type WorkbenchTemplate = {
  id: string | null;
  code: string;
  name: string;
  letterType: string;
  version: string;
  subject: string;
  body: string;
  /** A built-in example not yet saved to this workspace. */
  example: boolean;
  summary: string;
  sample: Record<string, string>;
  updatedAt: string | null;
};

export type WorkbenchIssue = {
  id: string;
  reference: string;
  templateName: string;
  letterType: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  issuedOn: string;
  approver: string;
  subject: string;
  body: string;
  edited: boolean;
  status: string;
};

export type LetterWorkbench = {
  canWrite: boolean;
  templates: WorkbenchTemplate[];
  issues: WorkbenchIssue[];
  employees: Array<{ id: string; code: string; name: string; designation: string }>;
  mergeFields: typeof MERGE_FIELDS;
};

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export async function getLetterWorkbench(access: Access): Promise<LetterWorkbench> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const canWrite = access.context.permissions.includes("employee.write");
  const self = access.context.employeeId ?? null;
  const [templateRows, issueRows, employeeRows] = await tenantTx(access, [
    sqlClient`select id, attributes, updated_at from letter_templates where tenant_id = ${access.tenantId} order by attributes->>'template_name'`,
    sqlClient`
      select gl.id, gl.attributes, gl.employee_id, e.employee_code, e.first_name, e.last_name
      from generated_letters gl
      join employees e on e.tenant_id = gl.tenant_id and e.id = gl.employee_id
      where gl.tenant_id = ${access.tenantId}
        and (${canWrite}::boolean or gl.employee_id = ${self}::uuid)
        and gl.attributes->>'status' is distinct from 'draft'
      order by gl.created_at desc limit 200
    `,
    sqlClient`
      select id, employee_code, first_name, last_name, designation from employees
      where tenant_id = ${access.tenantId} and status = 'active'
        and (${canWrite}::boolean or id = ${self}::uuid)
      order by employee_code limit 2000
    `,
  ]);
  const saved: WorkbenchTemplate[] = (templateRows as Array<{ id: string; attributes: Record<string, unknown>; updated_at: unknown }>).map((row) => {
    const attributes = row.attributes ?? {};
    const code = str(attributes.template_code);
    const example = LETTER_EXAMPLES.find((entry) => entry.code === code);
    return {
      id: row.id,
      code,
      name: str(attributes.template_name) || str(attributes.name) || code || "Untitled template",
      letterType: str(attributes.letter_type) || example?.letterType || "",
      version: str(attributes.version) || "v1",
      subject: str(attributes.subject),
      body: str(attributes.body),
      example: false,
      summary: example?.summary ?? "",
      sample: example?.sample ?? {},
      updatedAt: row.updated_at ? new Date(String(row.updated_at)).toISOString() : null,
    };
  });
  const savedCodes = new Set(saved.map((entry) => entry.code));
  const examples: WorkbenchTemplate[] = LETTER_EXAMPLES.filter((entry) => !savedCodes.has(entry.code)).map((entry) => ({
    id: null,
    code: entry.code,
    name: entry.name,
    letterType: entry.letterType,
    version: "v1",
    subject: entry.subject,
    body: entry.body,
    example: true,
    summary: entry.summary,
    sample: entry.sample,
    updatedAt: null,
  }));
  const issues: WorkbenchIssue[] = (
    issueRows as Array<{ id: string; attributes: Record<string, unknown>; employee_id: string; employee_code: string | null; first_name: string | null; last_name: string | null }>
  ).map((row) => {
    const attributes = row.attributes ?? {};
    return {
      id: row.id,
      reference: str(attributes.letter_reference),
      templateName: str(attributes.template_name),
      letterType: str(attributes.letter_type),
      employeeId: row.employee_id,
      employeeName: `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim(),
      employeeCode: row.employee_code ?? "",
      issuedOn: str(attributes.issued_on),
      approver: str(attributes.approver),
      subject: str(attributes.rendered_subject),
      body: str(attributes.rendered_body),
      edited: attributes.edited === true,
      status: str(attributes.status) || "issued",
    };
  });
  return {
    canWrite,
    templates: [...saved, ...examples],
    issues,
    employees: (employeeRows as Array<{ id: string; employee_code: string | null; first_name: string | null; last_name: string | null; designation: string | null }>).map((row) => ({
      id: row.id,
      code: row.employee_code ?? "",
      name: `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim(),
      designation: row.designation ?? "",
    })),
    mergeFields: MERGE_FIELDS,
  };
}

export const renderLetterSchema = z.object({
  subject: z.string().max(200),
  body: z.string().max(20_000),
  employeeId: z.guid(),
  manualFields: z.record(z.string().trim().min(1).max(60), z.string().max(500)).default({}),
});

async function mergeEmployee(access: Access, employeeId: string): Promise<MergeEmployee> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select e.first_name, e.last_name, e.designation, e.location, e.joining_date::text as joining_date,
             e.metadata->>'confirmation_date' as confirmation_date,
             case when mgr.id is null then null
               else trim(coalesce(mgr.first_name, '') || ' ' || coalesce(mgr.last_name, '')) end as manager_name
      from employees e
      left join employees mgr on mgr.tenant_id = e.tenant_id and mgr.id = e.manager_employee_id
      where e.tenant_id = ${access.tenantId} and e.id = ${employeeId} limit 1
    `,
  ]);
  const row = (rows as Array<{ first_name: string | null; last_name: string | null; designation: string | null; location: string | null; joining_date: string | null; confirmation_date: string | null; manager_name: string | null }>)[0];
  if (!row) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  return {
    firstName: row.first_name,
    lastName: row.last_name,
    designation: row.designation,
    joiningDate: row.joining_date,
    location: row.location,
    managerName: row.manager_name && row.manager_name.trim() ? row.manager_name.trim() : null,
    confirmationDate: row.confirmation_date,
  };
}

/** Fill any subject and body for one employee. Nothing is saved. */
export async function renderLetterDraft(access: Access, input: z.infer<typeof renderLetterSchema>) {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const self = access.context.employeeId ?? null;
  if (!access.context.permissions.includes("employee.write") && input.employeeId !== self) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "You can preview letters only for yourself." });
  }
  const employee = await mergeEmployee(access, input.employeeId);
  const subject = renderTemplate(input.subject, employee, input.manualFields);
  const body = renderTemplate(input.body, employee, input.manualFields);
  const invalid = validateTemplateMergeFields(`${input.subject}\n${input.body}`);
  return {
    subject: subject.text,
    body: body.text,
    values: { ...subject.values, ...body.values },
    unresolved: [...subject.unresolved, ...body.unresolved].filter(
      (entry, index, all) => all.findIndex((other) => other.field === entry.field) === index,
    ),
    invalid,
  };
}

/** Adopt every built-in example the workspace does not already hold. */
export async function installLetterExamples(access: Access, requestId: string) {
  enforce(access.context, "employee.write", { tenantId: access.tenantId });
  const [rows] = await tenantTx(access, [
    sqlClient`select attributes->>'template_code' as code from letter_templates where tenant_id = ${access.tenantId}`,
  ]);
  const have = new Set((rows as Array<{ code: string | null }>).map((row) => row.code));
  const installed: string[] = [];
  for (const example of LETTER_EXAMPLES) {
    if (have.has(example.code)) continue;
    await saveLetterTemplate(
      access,
      {
        templateCode: example.code,
        templateName: example.name,
        letterType: example.letterType as never,
        version: "v1",
        subject: example.subject,
        body: example.body,
        approvalRequired: false,
        reason: "Built-in example letter adopted",
      },
      requestId,
    );
    installed.push(example.code);
  }
  return { installed };
}

/** A workbench draft (any template, saved or being edited) for one employee, drawn on the company letterhead. */
export async function renderLetterDraftPdf(access: Access, input: z.infer<typeof renderLetterSchema>): Promise<{ bytes: Uint8Array; fileName: string }> {
  const draft = await renderLetterDraft(access, input);
  const [rows] = await tenantTx(access, [
    sqlClient`select trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as name, e.employee_code, e.designation, coalesce(dp.attributes->>'name', e.department) as department, e.legal_entity_id
      from employees e left join departments dp on dp.tenant_id = e.tenant_id and dp.attributes->>'code' = e.department
      where e.tenant_id = ${access.tenantId} and e.id = ${input.employeeId} limit 1`,
  ]);
  const person = (rows as Array<{ name: string; employee_code: string | null; designation: string | null; department: string | null; legal_entity_id: string | null }>)[0];
  const identity = await loadCompanyIdentity(access, { legalEntityId: person?.legal_entity_id ?? null });
  const issuedOn = new Date().toISOString().slice(0, 10);
  const bytes = renderLetterPdf({
    identity,
    dateText: letterDate(issuedOn) ?? issuedOn,
    generatedOn: letterDate(issuedOn) ?? issuedOn,
    reference: null,
    addressee: [person?.name ? `${person.name}${person.employee_code ? ` (${person.employee_code})` : ""}` : "", person?.designation ?? "", person?.department ?? ""].filter(Boolean),
    subject: draft.subject,
    salutationName: person?.name || null,
    body: draft.body,
    signatoryName: null,
    signatoryDesignation: null,
  });
  return { bytes, fileName: `letter-${person?.employee_code ?? "draft"}.pdf` };
}
