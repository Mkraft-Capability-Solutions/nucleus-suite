import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { picklistValues } from "@/lib/picklists";
import { activityVisibility } from "@/server/identity/visibility";
import { enforce, tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { pdfMoney } from "@/lib/documents/payslip-pdf";
import { renderLetterPdf } from "@/lib/documents/letter-layout";
import { loadCompanyIdentity } from "@/server/documents/company-identity";
import { HR_LETTER_TYPES, hrLetterParts, letterDate, renderHrLetter, type HrLetterEmployee, type HrLetterType } from "./render";

/** SCR-067 Letters and issue register: template library plus issued letters in one queue. */
export type LetterState = "template_active" | "draft" | "pending_approval" | "issued" | "reissued";

export type LetterKind = "template" | "issue";

function normalizeStatus(raw: string | null | undefined): string {
  return (raw ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
}

/**
 * Pure letter-state derivation mirrored by LETTER_ISSUE_STATUS_CASE below (unit-tested).
 * Templates are always live; issues honour supersession first, then an explicit
 * status, then the presence of an issue date, then the template approval gate.
 */
export function deriveLetterState(
  kind: LetterKind,
  raw: { approvalRequired?: boolean; issuedOn?: string | null; supersededBy?: string | null; status?: string | null },
): LetterState {
  if (kind === "template") return "template_active";
  if ((raw.supersededBy ?? "").trim() !== "") return "reissued";
  const status = normalizeStatus(raw.status);
  if (status === "draft" || status === "pending_approval" || status === "issued") return status;
  if ((raw.issuedOn ?? "").trim() !== "") return "issued";
  if (raw.approvalRequired === true) return "pending_approval";
  return "draft";
}

/** Excel-shape and legacy-shape templates carry the display name under different keys. */
export function letterTemplateName(attributes: Record<string, unknown>): string {
  const excel = attributes?.template_name;
  if (typeof excel === "string" && excel.trim() !== "") return excel;
  const legacy = attributes?.name;
  if (typeof legacy === "string" && legacy.trim() !== "") return legacy;
  return "Letter template";
}

/** SQL mirror of letterTemplateName for the alias given. */
const templateNameSql = (alias: string) =>
  `coalesce(nullif(${alias}.attributes->>'template_name', ''), nullif(${alias}.attributes->>'name', ''), 'Letter template')`;

/** SQL mirror of deriveLetterState for issues. Requires the gl and tpl aliases. */
const LETTER_ISSUE_STATUS_CASE = `case
  when coalesce(gl.attributes->>'superseded_by', '') <> '' then 'reissued'
  when replace(lower(trim(coalesce(gl.attributes->>'status', ''))), ' ', '_') in ('draft', 'pending_approval', 'issued')
    then replace(lower(trim(coalesce(gl.attributes->>'status', ''))), ' ', '_')
  when coalesce(gl.attributes->>'issued_on', '') <> '' then 'issued'
  when lower(coalesce(tpl.attributes->>'approval_required', 'false')) = 'true' then 'pending_approval'
  else 'draft' end`;

const TEMPLATE_SELECT = `select lt.id,
    'template' as kind,
    ${templateNameSql("lt")} as letter,
    coalesce(nullif(lt.attributes->>'template_code', ''), lt.id::text) as reference,
    null::text as employee_code,
    null::text as employee_name,
    lt.attributes->>'version' as version,
    null::text as effective_date,
    null::text as approver,
    lt.attributes->>'letter_type' as letter_type,
    null::jsonb as delivery_channels,
    false as acknowledgement_required,
    null::text as reprint_reason,
    'template_active' as status,
    0 as sort_group
  from letter_templates lt
  where lt.tenant_id = $1
    and (coalesce(lt.attributes->>'template_name', '') || ' ' || coalesce(lt.attributes->>'name', '') || ' '
      || coalesce(lt.attributes->>'template_code', '')) ilike $2`;

const ISSUE_EMPLOYEE_JOIN = `left join employees e on e.tenant_id = gl.tenant_id
    and e.id = coalesce(gl.employee_id, (gl.attributes->>'employee_id')::uuid)`;

const ISSUE_SELECT = `select gl.id,
    'issue' as kind,
    ${templateNameSql("tpl")} as letter,
    coalesce(nullif(gl.attributes->>'letter_reference', ''), gl.id::text) as reference,
    e.employee_code,
    case when e.id is null then null else e.first_name || ' ' || e.last_name end as employee_name,
    coalesce(gl.attributes->>'template_version', tpl.attributes->>'version') as version,
    gl.attributes->>'issued_on' as effective_date,
    gl.attributes->>'approver' as approver,
    gl.attributes->>'letter_type' as letter_type,
    gl.attributes->'delivery_channels' as delivery_channels,
    coalesce((gl.attributes->>'acknowledgement_required')::boolean, false) as acknowledgement_required,
    gl.attributes->>'reprint_reason' as reprint_reason,
    (${LETTER_ISSUE_STATUS_CASE}) as status,
    1 as sort_group
  from generated_letters gl
  left join letter_templates tpl on tpl.tenant_id = gl.tenant_id and tpl.id = gl.letter_template_id
  ${ISSUE_EMPLOYEE_JOIN}
  where gl.tenant_id = $1 and e.id = any($3::uuid[])
    and (${templateNameSql("tpl")} || ' ' || coalesce(gl.attributes->>'letter_reference', '') || ' '
      || coalesce(e.employee_code, '') || ' ' || coalesce(e.first_name, '') || ' '
      || coalesce(e.last_name, '')) ilike $2`;

export type LetterRegisterRow = {
  id: string;
  kind: LetterKind;
  letter: string;
  reference: string;
  employee_code: string | null;
  employee_name: string | null;
  version: string | null;
  effective_date: string | null;
  approver: string | null;
  letter_type: string | null;
  delivery_channels: string[] | null;
  acknowledgement_required: boolean;
  reprint_reason: string | null;
  status: LetterState;
};

export type LetterIssueRow = {
  id: string;
  reference: string;
  employee_code: string | null;
  employee_name: string | null;
  issued_on: string | null;
  status: LetterState;
};

/** Unified queue: the template library first, then every issued letter. */
export async function listLettersRegister(access: Access, search: string): Promise<LetterRegisterRow[]> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const like = `%${search.replace(/[%_]/g, "").slice(0, 80)}%`;
  // Activity ladder: issued letters only for employees the caller may see (templates are not personal activity).
  const visible = await activityVisibility(access);
  const [rows] = await tenantTx(access, [
    sqlClient.query(
      `select id, kind, letter, reference, employee_code, employee_name, version, effective_date, approver,
              letter_type, delivery_channels, acknowledgement_required, reprint_reason, status
       from (
         ${TEMPLATE_SELECT}
         union all
         ${ISSUE_SELECT}
       ) queue
       order by sort_group asc, reference asc limit 100`,
      [access.tenantId, like, visible.employeeIds],
    ),
  ]);
  return rows as LetterRegisterRow[];
}

/** Single template or issued letter, with downstream issues and an isolated audit trail. */
export async function getLetterRecord(access: Access, id: string, kind: LetterKind) {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const visible = await activityVisibility(access);
  const [rows] = await tenantTx(access, [
    kind === "template"
      ? sqlClient.query(
          `select lt.id,
             'template' as kind,
             ${templateNameSql("lt")} as letter,
             coalesce(nullif(lt.attributes->>'template_code', ''), lt.id::text) as reference,
             null::text as employee_code,
             null::text as employee_name,
             lt.attributes->>'version' as version,
             null::text as effective_date,
             null::text as approver,
             lt.attributes->>'letter_type' as letter_type,
             null::jsonb as delivery_channels,
             false as acknowledgement_required,
             null::text as reprint_reason,
             'template_active' as status,
             coalesce(lt.attributes->>'subject', '') as subject,
             lt.attributes as attributes
           from letter_templates lt
           where lt.tenant_id = $1 and lt.id = $2::uuid limit 1`,
          [access.tenantId, id],
        )
      : sqlClient.query(
          `select gl.id,
             'issue' as kind,
             ${templateNameSql("tpl")} as letter,
             coalesce(nullif(gl.attributes->>'letter_reference', ''), gl.id::text) as reference,
             e.employee_code,
             case when e.id is null then null else e.first_name || ' ' || e.last_name end as employee_name,
             coalesce(gl.attributes->>'template_version', tpl.attributes->>'version') as version,
             gl.attributes->>'issued_on' as effective_date,
             gl.attributes->>'approver' as approver,
             gl.attributes->>'letter_type' as letter_type,
             gl.attributes->'delivery_channels' as delivery_channels,
             coalesce((gl.attributes->>'acknowledgement_required')::boolean, false) as acknowledgement_required,
             gl.attributes->>'reprint_reason' as reprint_reason,
             (${LETTER_ISSUE_STATUS_CASE}) as status,
             coalesce(tpl.attributes->>'subject', '') as subject,
             gl.attributes as attributes
           from generated_letters gl
           left join letter_templates tpl on tpl.tenant_id = gl.tenant_id and tpl.id = gl.letter_template_id
           ${ISSUE_EMPLOYEE_JOIN}
           where gl.tenant_id = $1 and gl.id = $2::uuid and e.id = any($3::uuid[]) limit 1`,
          [access.tenantId, id, visible.employeeIds],
        ),
  ]);
  const record = (rows as LetterRegisterRow[])[0];
  if (!record) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  let issues: LetterIssueRow[] = [];
  if (kind === "template") {
    const [issueRows] = await tenantTx(access, [
      sqlClient.query(
        `select gl.id,
           coalesce(nullif(gl.attributes->>'letter_reference', ''), gl.id::text) as reference,
           e.employee_code,
           case when e.id is null then null else e.first_name || ' ' || e.last_name end as employee_name,
           gl.attributes->>'issued_on' as issued_on,
           (${LETTER_ISSUE_STATUS_CASE}) as status
         from generated_letters gl
         left join letter_templates tpl on tpl.tenant_id = gl.tenant_id and tpl.id = gl.letter_template_id
         ${ISSUE_EMPLOYEE_JOIN}
         where gl.tenant_id = $1 and gl.letter_template_id = $2::uuid and e.id = any($3::uuid[])
         order by coalesce(gl.attributes->>'issued_on', '') desc, gl.created_at desc limit 20`,
        [access.tenantId, id, visible.employeeIds],
      ),
    ]);
    issues = issueRows as LetterIssueRow[];
  }
  let auditTrail: Array<Record<string, unknown>> = [];
  try {
    const auditVisible = await activityVisibility(access);
    const [auditRows] = await tenantTx(access, [
      sqlClient`select id, action, reason, created_at::text as created_at from audit_events
        where tenant_id = ${access.tenantId} and entity_type in ('letter_template', 'generated_letter')
          and entity_id = ${id}
          and (actor_user_id = any(${auditVisible.userIds}::text[]) or (${auditVisible.seesPlatformActions}::boolean and (actor_user_id is null
            or action like 'platform.%' or not exists (select 1 from memberships pm where pm.tenant_id = audit_events.tenant_id and pm.user_id = audit_events.actor_user_id))))
        order by created_at desc limit 20`,
    ]);
    auditTrail = auditRows as Array<Record<string, unknown>>;
  } catch {
    auditTrail = [];
  }
  return { record, issues, auditTrail };
}

/** Audit action bound as a parameter so the SQL text stays free of dotted identifiers. */
const ISSUE_ACTION = "letter.issue";

/**
 * Letter issue (FRM-EXP-01). `approver` is the workbook's signatory - the person the
 * letter is issued under - and is left under the name the register already prints.
 *
 * A reprint carries the template version the original was issued on, never the current
 * one; that is the whole point of retaining the version, and it is why a reprint copies
 * the original's version rather than re-reading the template.
 */
export const REPRINT_REASON_MIN_LENGTH = 10;

export const issueLetterSchema = z.object({
  letterType: z.enum(picklistValues("PL_LETTER_TYPE")),
  templateId: z.guid(),
  employeeId: z.guid(),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  approver: z.string().trim().min(2).max(120),
  deliveryChannels: z.array(z.enum(picklistValues("PL_RELEASE_CHANNEL"))).min(1).default(["email", "employee_portal"]),
  acknowledgementRequired: z.boolean().default(true),
  /** Values for the merge fields a template cannot fill from the record itself. */
  manualFields: z.record(z.string().trim().min(1).max(60), z.string().trim().max(500)).optional(),
  reprintOfLetterId: z.guid().optional(),
  reprintReason: z.string().trim().min(REPRINT_REASON_MIN_LENGTH).max(200).optional(),
  reason: z.string().trim().min(3).max(500),
}).refine(
  (input) => input.reprintOfLetterId === undefined || input.reprintReason !== undefined,
  { path: ["reprintReason"], message: `A reprint needs a reason of at least ${REPRINT_REASON_MIN_LENGTH} characters.` },
);

export type IssueLetterInput = z.infer<typeof issueLetterSchema>;

/** Deterministic human reference derived from the new row id; no sequence is invented. */
export function letterReferenceFor(id: string, effectiveDate: string): string {
  const year = effectiveDate.slice(0, 4);
  const suffix = id.replace(/-/g, "").slice(0, 6).toUpperCase();
  return `LTR-${year}-${suffix}`;
}

/** Issue a letter from a template to an employee. */
export async function issueLetter(
  access: Access,
  input: IssueLetterInput,
  requestId: string,
): Promise<{ id: string; reference: string }> {
  enforce(access.context, "employee.write", { tenantId: access.tenantId });
  const [templateRows, employeeRows] = await tenantTx(access, [
    sqlClient`select id, attributes->>'version' as version from letter_templates where tenant_id = ${access.tenantId} and id = ${input.templateId} limit 1`,
    sqlClient`select id from employees where tenant_id = ${access.tenantId} and id = ${input.employeeId} limit 1`,
  ]);
  if ((templateRows as unknown[]).length === 0 || (employeeRows as unknown[]).length === 0) {
    throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  }
  let templateVersion = (templateRows as Array<{ version: string | null }>)[0]?.version ?? null;
  if (input.reprintOfLetterId) {
    const [originalRows] = await tenantTx(access, [
      sqlClient`select id, attributes->>'template_version' as template_version from generated_letters
        where tenant_id = ${access.tenantId} and id = ${input.reprintOfLetterId} limit 1`,
    ]);
    const original = (originalRows as Array<{ id: string; template_version: string | null }>)[0];
    if (!original) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The letter being reprinted was not found." });
    templateVersion = original.template_version ?? templateVersion;
  }
  const id = randomUUID();
  const reference = letterReferenceFor(id, input.effectiveDate);
  const attributes = {
    letter_type: input.letterType,
    template_version: templateVersion,
    issued_on: input.effectiveDate,
    approver: input.approver,
    delivery_channels: input.deliveryChannels,
    acknowledgement_required: input.acknowledgementRequired,
    manual_fields: input.manualFields ?? null,
    reprint_of: input.reprintOfLetterId ?? null,
    reprint_reason: input.reprintReason ?? null,
    status: "issued",
    letter_reference: reference,
  };
  await tenantTx(access, [
    sqlClient`insert into generated_letters (id, tenant_id, letter_template_id, employee_id, attributes)
      values (${id}, ${access.tenantId}, ${input.templateId}, ${input.employeeId}, ${JSON.stringify(attributes)}::jsonb)`,
    ...(input.reprintOfLetterId ? [sqlClient`update generated_letters
      set attributes = attributes || jsonb_build_object('superseded_by', ${id}::text), updated_at = now()
      where tenant_id = ${access.tenantId} and id = ${input.reprintOfLetterId}`] : []),
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId},
        ${ISSUE_ACTION}, 'generated_letter', ${id}, ${input.reason},
        ${JSON.stringify({ ...attributes, template_id: input.templateId, employee_id: input.employeeId })}::jsonb,
        ${uuidOrNull(requestId)}::uuid)
    `,
  ]);
  return { id, reference };
}


type EmployeeData = HrLetterEmployee & {
  id: string;
  employer_name: string | null;
};

/** Monthly pay components of a salary assignment, in a fixed order; derived totals and rates are left out. */
const PAY_COMPONENT_KEYS: Array<[string, string]> = [["basic_minor", "Basic salary"], ["hra_minor", "House rent allowance"], ["da_minor", "Dearness allowance"], ["conveyance_minor", "Conveyance allowance"], ["special_allowance_minor", "Special allowance"]];
export function payComponents(assignment: Record<string, unknown> | null, basicSalaryMinor: number | string | null): Array<{ label: string; minor: number }> {
  // The breakdown is printed only when the assignment agrees with the employee's own basic salary; otherwise the letter states the basic alone.
  if (!assignment || basicSalaryMinor === null || Number(assignment.basic_minor) !== Number(basicSalaryMinor)) return [];
  return PAY_COMPONENT_KEYS.flatMap(([key, label]) => { const minor = Number(assignment[key]); return Number.isSafeInteger(minor) && minor > 0 ? [{ label, minor }] : []; });
}

async function fetchEmployee(access: Access, employeeId: string): Promise<EmployeeData> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select e.id, e.first_name, e.last_name, e.employee_code, e.designation, coalesce(dp.attributes->>'name', e.department) as department, coalesce(lc.attributes->>'name', e.location) as location,
             e.joining_date::text as joining_date, e.basic_salary_minor, e.currency, e.probation_end_date::text as probation_end_date,
             coalesce(le.legal_name, t.name) as employer_name,
             nullif(trim(coalesce(m.first_name, '') || ' ' || coalesce(m.last_name, '')), '') as manager_name, nullif(trim(m.designation), '') as manager_designation,
             wc.attributes->>'name' as worker_category, cc.attributes->>'name' as cost_centre,
             sa.attributes as salary_assignment
      from employees e
      left join employees m on m.tenant_id = e.tenant_id and m.id = e.manager_employee_id
      left join worker_categories wc on wc.tenant_id = e.tenant_id and wc.attributes->>'code' = e.worker_category
      left join cost_centers cc on cc.tenant_id = e.tenant_id and cc.attributes->>'code' = e.cost_center
      left join lateral (select x.attributes from employee_salary_assignments x where x.tenant_id = e.tenant_id and x.employee_id = e.id order by x.created_at desc limit 1) sa on true
      join tenants t on t.id = e.tenant_id
      left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
      left join departments dp on dp.tenant_id = e.tenant_id and dp.attributes->>'code' = e.department
      left join locations lc on lc.tenant_id = e.tenant_id and lc.attributes->>'code' = e.location
      where e.tenant_id = ${access.tenantId} and e.id = ${employeeId} limit 1
    `,
  ]);
  const row = (rows as Array<EmployeeData & { salary_assignment: Record<string, unknown> | null }>)[0];
  if (!row) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Employee not found." });
  const { salary_assignment: assignment, ...emp } = row;
  return { ...emp, pay_components: payComponents(assignment, emp.basic_salary_minor) };
}

export const generateLetterSchema = z.object({
  employeeId: z.guid(),
  letterType: z.enum(HR_LETTER_TYPES),
  attributes: z.record(z.string(), z.unknown()).optional().default({}),
});

export type GeneratedHrLetter = { id: string; letterType: string; content: string; employeeId: string; employeeName: string };

function employeeNameOf(emp: { first_name: string | null; last_name: string | null; employee_code?: string | null }): string {
  return [emp.first_name, emp.last_name].filter((part) => typeof part === "string" && part.trim() !== "").join(" ") || emp.employee_code || "";
}

export async function generateHrLetter(access: Access, input: z.infer<typeof generateLetterSchema>, requestId: string): Promise<GeneratedHrLetter> {
  enforce(access.context, "employee.write", { tenantId: access.tenantId });
  const emp = await fetchEmployee(access, input.employeeId);
  const content = renderHrLetter({
    employee: emp,
    letterType: input.letterType,
    attributes: input.attributes,
    employerName: emp.employer_name,
    issuedOn: new Date().toISOString().slice(0, 10),
  });
  const id = randomUUID();
  await tenantTx(access, [
    sqlClient`
      insert into hr_letters (id, tenant_id, employee_id, letter_type, content, generated_by_membership_id, attributes)
      values (${id}, ${access.tenantId}, ${input.employeeId}, ${input.letterType}, ${content}, ${access.context.membershipId},
        ${JSON.stringify(input.attributes)}::jsonb)
    `,
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId},
        'people.letter_generate', 'hr_letter', ${id},
        'HR letter generated',
        ${JSON.stringify({ letterType: input.letterType, employeeId: input.employeeId })}::jsonb,
        ${uuidOrNull(requestId)}::uuid)
    `,
  ]);
  return { id, letterType: input.letterType, content, employeeId: input.employeeId, employeeName: employeeNameOf(emp) };
}

/** The stored letter, so an idempotent replay returns exactly what the first request generated. */
export async function getHrLetter(access: Access, id: string): Promise<GeneratedHrLetter> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const [rows] = await tenantTx(access, [
    sqlClient`
      select l.id, l.letter_type, l.content, l.employee_id, e.first_name, e.last_name, e.employee_code
      from hr_letters l join employees e on e.id = l.employee_id and e.tenant_id = l.tenant_id
      where l.tenant_id = ${access.tenantId} and l.id = ${id} limit 1
    `,
  ]);
  const row = (rows as Array<{ id: string; letter_type: string; content: string; employee_id: string; first_name: string | null; last_name: string | null; employee_code: string | null }>)[0];
  if (!row) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  return { id: row.id, letterType: row.letter_type, content: row.content, employeeId: row.employee_id, employeeName: employeeNameOf(row) };
}

export async function listHrLetters(access: Access, args: { employeeId?: string | null; letterType?: string | null; page: number; pageSize: number }) {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const offset = (args.page - 1) * args.pageSize;
  const visible = await activityVisibility(access);
  const [countRows, rows] = await tenantTx(access, [
    sqlClient`
      select count(*)::int as total from hr_letters
      where tenant_id = ${access.tenantId} and employee_id = any(${visible.employeeIds}::uuid[])
        and (${args.employeeId ?? null}::uuid is null or employee_id = ${args.employeeId ?? null}::uuid)
        and (${args.letterType ?? null}::text is null or letter_type = ${args.letterType ?? null}::text)
    `,
    sqlClient`
      select l.id, l.employee_id, l.letter_type, l.generated_at, l.attributes,
             e.first_name, e.last_name, e.employee_code
      from hr_letters l
      join employees e on e.id = l.employee_id and e.tenant_id = l.tenant_id
      where l.tenant_id = ${access.tenantId} and l.employee_id = any(${visible.employeeIds}::uuid[])
        and (${args.employeeId ?? null}::uuid is null or l.employee_id = ${args.employeeId ?? null}::uuid)
        and (${args.letterType ?? null}::text is null or l.letter_type = ${args.letterType ?? null}::text)
      order by l.generated_at desc
      limit ${args.pageSize} offset ${offset}
    `,
  ]);
  const total = ((countRows as Array<{ total: number }>)[0]?.total ?? 0);
  return { items: rows, total };
}

/** The stored HR letter drawn on its company's letterhead; the text is re-derived from the employee record and the letter's own attributes. */
export async function renderHrLetterPdf(access: Access, id: string): Promise<{ bytes: Uint8Array; fileName: string }> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const [rows] = await tenantTx(access, [
    sqlClient`
      select l.id, l.employee_id, l.letter_type, l.attributes, l.generated_at::text as generated_at, e.legal_entity_id
      from hr_letters l join employees e on e.id = l.employee_id and e.tenant_id = l.tenant_id
      where l.tenant_id = ${access.tenantId} and l.id = ${id} limit 1
    `,
  ]);
  const row = (rows as Array<{ id: string; employee_id: string; letter_type: HrLetterType; attributes: Record<string, unknown> | null; generated_at: string | null; legal_entity_id: string | null }>)[0];
  if (!row) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  const visible = await activityVisibility(access);
  if (!visible.employeeIds.includes(row.employee_id)) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  return renderEmployeeLetterPdf(access, { employeeId: row.employee_id, legalEntityId: row.legal_entity_id, letterType: row.letter_type, attributes: row.attributes ?? {}, issuedAt: row.generated_at, seed: row.id });
}

/** An HR letter of one type for one employee, drawn on its company's letterhead from the employee record (also used by the document library at view time). */
export async function renderEmployeeLetterPdf(access: Access, input: { employeeId: string; legalEntityId: string | null; letterType: HrLetterType; attributes: Record<string, unknown>; issuedAt: string | null; seed: string }): Promise<{ bytes: Uint8Array; fileName: string }> {
  const emp = await fetchEmployee(access, input.employeeId);
  const identity = await loadCompanyIdentity(access, { legalEntityId: input.legalEntityId });
  const issuedOn = (input.issuedAt ?? new Date().toISOString()).slice(0, 10);
  const attributes = input.attributes;
  const parts = hrLetterParts({ employee: emp, letterType: input.letterType, attributes, employerName: identity.legalName || emp.employer_name, issuedOn, formatMoney: pdfMoney, seed: input.seed });
  const signatoryText = typeof attributes.signatory === "string" ? attributes.signatory.trim() : "";
  const [signatoryName, ...designation] = signatoryText ? signatoryText.split(/\s*,\s*/) : [null];
  const bytes = renderLetterPdf({
    identity,
    dateText: letterDate(parts.eventDate) ?? parts.eventDate,
    generatedOn: letterDate(issuedOn) ?? issuedOn,
    reference: `${input.letterType.toUpperCase().slice(0, 3)}/${parts.eventDate.slice(0, 4)}/${input.seed.slice(0, 8).toUpperCase()}`,
    addressee: [parts.name + (parts.code ? ` (${parts.code})` : ""), parts.designation, parts.department].filter((part) => part && part !== "[not recorded]"),
    subject: parts.subject,
    salutationName: parts.name,
    body: parts.body.join("\n\n"),
    signatoryName: signatoryName ?? null,
    signatoryDesignation: designation.join(", ") || null,
  });
  return { bytes, fileName: `${input.letterType}-${emp.employee_code ?? input.seed.slice(0, 8)}.pdf` };
}
