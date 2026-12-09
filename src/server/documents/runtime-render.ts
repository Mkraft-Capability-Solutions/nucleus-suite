import "server-only";

import { sqlClient } from "@/lib/db";
import { runtimeKind, type RuntimeKind } from "@/lib/documents/file-plan";
import { documentLabels, fill } from "@/lib/documents/labels";
import { renderLetterPdf } from "@/lib/documents/letter-layout";
import { recordFacts, recordKind, renderRecordPdf } from "@/lib/documents/record-layout";
import { renderResumePdf, type ResumeEducation, type ResumeRole } from "@/lib/documents/resume-layout";
import { loadCompanyIdentity } from "@/server/documents/company-identity";
import { renderEmployeeLetterPdf } from "@/server/letters/service";
import { tenantTx, type Access } from "@/server/platform/access";

/** What a library record is, read from its title (see `src/lib/documents/file-plan.ts`): drawn from the database at view time in that template. */
export { runtimeKind, type RuntimeKind };

type EmployeeRow = {
  id: string; first_name: string | null; last_name: string | null; employee_code: string | null; designation: string | null;
  department: string | null; location: string | null; joining_date: string | null; date_of_birth: string | null; nationality: string | null;
  work_email: string | null; legal_entity_id: string | null; employer: string | null; metadata: Record<string, unknown> | null;
  mobile: string | null; personal_email: string | null;
  pan_number: string | null; aadhaar_last4: string | null; passport_number_last4: string | null; visa_number_last4: string | null; work_permit_number: string | null;
  passport_issue_date: string | null; passport_expiry_date: string | null; passport_issuing_country: string | null;
  visa_issue_date: string | null; visa_expiry_date: string | null; visa_issuing_country: string | null; work_permit_expiry_date: string | null;
};
type HistoryRow = { effective_from: string; legal_entity_name: string | null; designation: string | null; department: string | null; location: string | null; movement_type: string | null };

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);

function dateText(iso: string | null, locale: string, style: "medium" | "month" = "medium"): string | null {
  const time = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(time)) return null;
  const options: Intl.DateTimeFormatOptions = style === "month" ? { month: "short", year: "numeric", timeZone: "UTC" } : { dateStyle: "medium", timeZone: "UTC" };
  return new Intl.DateTimeFormat(locale, options).format(new Date(time));
}

function country(code: string | null, locale: string): string | null {
  if (!code) return null;
  if (!/^[A-Za-z]{2}$/.test(code)) return code;
  try { return new Intl.DisplayNames([locale], { type: "region" }).of(code.toUpperCase()) ?? code; } catch { return code; }
}

async function loadEmployee(access: Access, employeeId: string): Promise<EmployeeRow | null> {
  const [rows] = await tenantTx(access, [sqlClient`
    select e.id, e.first_name, e.last_name, e.employee_code, coalesce(j.attributes->>'name', e.designation) as designation,
           coalesce(dp.attributes->>'name', e.department) as department, coalesce(lc.attributes->>'name', e.location) as location,
           e.joining_date::text as joining_date, e.date_of_birth::text as date_of_birth,
           coalesce(nullif(trim(e.home_country), ''), e.metadata->>'nationality') as nationality, e.work_email, e.legal_entity_id,
           coalesce(le.legal_name, t.name) as employer, e.metadata,
           e.pan_number, e.aadhaar_last4, e.passport_number_last4, e.visa_number_last4, e.work_permit_number,
           e.passport_issue_date::text as passport_issue_date, e.passport_expiry_date::text as passport_expiry_date, e.passport_issuing_country,
           e.visa_issue_date::text as visa_issue_date, e.visa_expiry_date::text as visa_expiry_date, e.visa_issuing_country,
           e.work_permit_expiry_date::text as work_permit_expiry_date,
           (select c.attributes->>'value' from employee_contacts c where c.tenant_id = e.tenant_id and c.employee_id = e.id and c.attributes->>'contactType' = 'mobile' order by c.updated_at desc limit 1) as mobile,
           (select c.attributes->>'value' from employee_contacts c where c.tenant_id = e.tenant_id and c.employee_id = e.id and c.attributes->>'contactType' = 'personal_email' order by c.updated_at desc limit 1) as personal_email
    from employees e join tenants t on t.id = e.tenant_id
    left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
    left join departments dp on dp.tenant_id = e.tenant_id and dp.attributes->>'code' = e.department
    left join locations lc on lc.tenant_id = e.tenant_id and lc.attributes->>'code' = e.location
    left join job_profiles j on j.tenant_id = e.tenant_id and j.attributes->>'code' = e.designation
    where e.tenant_id = ${access.tenantId} and e.id = ${employeeId} limit 1`]);
  return (rows as EmployeeRow[])[0] ?? null;
}

async function renderResume(access: Access, employee: EmployeeRow, locale: string): Promise<Uint8Array> {
  const t = documentLabels(locale).resume;
  const identity = await loadCompanyIdentity(access, { legalEntityId: employee.legal_entity_id, locale });
  const [historyRows] = await tenantTx(access, [sqlClient`
    select h.effective_from::text as effective_from, h.legal_entity_name, h.designation, h.movement_type,
      -- names, never internal codes: a code with no name on record is left out
      coalesce(dp.attributes->>'name', case when h.department ~ '^[A-Z]{2,}-[A-Z0-9-]+$' then null else h.department end) as department,
      coalesce(lc.attributes->>'name', case when h.location ~ '^[A-Z]{2,}-[A-Z0-9-]+$' then null else h.location end) as location
    from employee_job_history h
    left join departments dp on dp.tenant_id = h.tenant_id and dp.attributes->>'code' = h.department
    left join locations lc on lc.tenant_id = h.tenant_id and lc.attributes->>'code' = h.location
    where h.tenant_id = ${access.tenantId} and h.employee_id = ${employee.id} order by h.effective_from desc limit 12`]);
  const history = historyRows as HistoryRow[];
  const employer = employee.employer ?? identity.legalName;
  const roles: ResumeRole[] = history.length
    ? history.map((row, index) => ({
        from: dateText(row.effective_from, locale, "month"),
        to: index === 0 ? null : dateText(history[index - 1]?.effective_from ?? null, locale, "month"),
        employer: row.legal_entity_name ?? employer,
        designation: text(row.designation),
        detail: [text(row.department), text(row.location)].filter(Boolean).join(" · ") || null,
      }))
    : [{ from: dateText(employee.joining_date, locale, "month"), to: null, employer, designation: employee.designation, detail: [employee.department, employee.location].filter(Boolean).join(" · ") || null }];
  const meta = employee.metadata ?? {};
  const previous = Array.isArray(meta.experience) ? (meta.experience as Array<Record<string, unknown>>) : [];
  for (const item of previous) {
    const name = text(item.employer);
    if (!name) continue;
    const reason = text(item.reasonForLeaving);
    roles.push({ from: dateText(text(item.fromDate), locale, "month"), to: dateText(text(item.toDate), locale, "month"), employer: name, designation: text(item.designation),
      detail: reason ? fill(t.reasonForLeaving, { reason }) : null });
  }
  const education: ResumeEducation[] = (Array.isArray(meta.education) ? (meta.education as Array<Record<string, unknown>>) : [])
    .map((item) => ({ degree: text(item.degree) ?? "", institute: text(item.institute), year: text(item.passingYear), highest: item.isHighest === true }))
    .filter((item) => item.degree);
  const name = [employee.first_name, employee.last_name].filter(Boolean).join(" ") || employee.employee_code || "";
  const joined = dateText(employee.joining_date, locale);
  const personal = [
    { label: t.dob, value: dateText(employee.date_of_birth, locale) },
    { label: t.nationality, value: country(employee.nationality, locale) },
  ].filter((item): item is { label: string; value: string } => Boolean(item.value));
  return renderResumePdf({
    identity, name, locale,
    headline: [employee.designation, employee.department].filter(Boolean).join(" · ") || null,
    summary: employee.designation && joined ? fill(t.summary, { designation: employee.designation, department: employee.department ?? "", location: employee.location ?? "", company: employer, joined }) : null,
    contact: [employee.work_email, employee.personal_email, employee.mobile, employee.location].filter((value): value is string => Boolean(text(value))),
    personal, experience: roles, education,
    generatedOn: dateText(new Date().toISOString(), locale) ?? "",
  });
}

/** Names of the organisation's active workplace policies (leave, attendance, overtime, gate pass), for the acknowledgement. */
async function policiesInForce(access: Access): Promise<string[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`select distinct name from (
        select attributes->>'name' as name from leave_policies where tenant_id = ${access.tenantId} and coalesce(attributes->>'status', 'active') = 'active'
        union all select attributes->>'name' from attendance_policies where tenant_id = ${access.tenantId} and coalesce(attributes->>'status', 'active') = 'active'
        union all select attributes->>'name' from overtime_policies where tenant_id = ${access.tenantId} and coalesce(attributes->>'status', 'active') = 'active'
        union all select attributes->>'name' from gate_pass_policies where tenant_id = ${access.tenantId} and coalesce(attributes->>'status', 'active') = 'active'
      ) p where nullif(trim(name), '') is not null and name !~ '[A-Z]{2,}-[A-Z0-9]+' order by name limit 14`,
  ]);
  return (rows as Array<{ name: string }>).map((row) => row.name.trim());
}

async function renderAcknowledgement(access: Access, employee: EmployeeRow, issuedAt: string | null, documentId: string, locale: string): Promise<Uint8Array> {
  const labels = documentLabels(locale);
  const identity = await loadCompanyIdentity(access, { legalEntityId: employee.legal_entity_id, locale });
  const issued = issuedAt ?? employee.joining_date ?? new Date().toISOString();
  const date = dateText(issued, locale) ?? issued.slice(0, 10);
  const name = [employee.first_name, employee.last_name].filter(Boolean).join(" ");
  const policies = await policiesInForce(access);
  return renderLetterPdf({
    identity, locale, dateText: date, generatedOn: dateText(new Date().toISOString(), locale),
    reference: `POL/${issued.slice(0, 4)}/${documentId.slice(0, 8).toUpperCase()}`,
    addressee: [name + (employee.employee_code ? ` (${employee.employee_code})` : ""), employee.designation, employee.department].filter((part): part is string => Boolean(text(part))),
    subject: labels.acknowledgement.subject,
    salutationName: name || null,
    body: [
      fill(labels.acknowledgement.body, { company: identity.legalName || employee.employer || "", date }),
      ...(policies.length ? [[fill(labels.acknowledgement.policiesIntro, { date }), ...policies.map((name) => `   •  ${name}`)].join("\n")] : []),
      labels.acknowledgement.declaration,
      labels.acknowledgement.signatureLine,
    ].join("\n\n"),
    signatoryName: null, signatoryDesignation: null,
  });
}

export type RuntimeDocumentInput = { id: string; title: string; employeeId: string; issuedOn: string | null; uploadedAt: string | null; locale?: string };

/** The document drawn now from the database in its template, or null when the record is not one generated from data. */
export async function renderLibraryDocument(access: Access, input: RuntimeDocumentInput): Promise<{ bytes: Uint8Array; fileName: string } | null> {
  const kind = runtimeKind(input.title);
  if (!kind) return null;
  const locale = input.locale ?? "en-IN";
  const employee = await loadEmployee(access, input.employeeId);
  if (!employee) return null;
  const code = employee.employee_code ?? input.id.slice(0, 8);
  if (kind.kind === "letter") {
    return renderEmployeeLetterPdf(access, { employeeId: employee.id, legalEntityId: employee.legal_entity_id, letterType: kind.letterType, attributes: {}, issuedAt: input.issuedOn, seed: input.id });
  }
  if (kind.kind === "acknowledgement") {
    return { bytes: await renderAcknowledgement(access, employee, input.issuedOn ?? input.uploadedAt, input.id, locale), fileName: `policy-acknowledgement-${code}.pdf` };
  }
  return { bytes: await renderResume(access, employee, locale), fileName: `resume-${code}.pdf` };
}

export type RecordDocumentInput = RuntimeDocumentInput & { type: string | null; code: string | null; expiresOn: string | null; verification: string | null };

/** Verification values the record carries, by the label printed for each; any other value is not printed. */
const VERIFICATION_LABEL: Record<string, "verified" | "pending" | "rejected"> = { verified: "verified", available: "verified", pending: "pending", rejected: "rejected" };

/** A file name from the document's title: letters, digits and dots, with single dashes between the words. */
export function recordFileName(title: string): string {
  const stem = title.replace(/[^\w.]+/g, "-").replace(/^-+|-+$/g, "");
  return `${stem || "document-record"}.pdf`;
}

/**
 * The document record sheet for a record the system holds that has no template of its own (identity and immigration
 * documents, education and medical certificates, contracts and the like): what is on record, on the company
 * letterhead. Null when the employee is not found.
 */
export async function renderDocumentRecord(access: Access, input: RecordDocumentInput): Promise<{ bytes: Uint8Array; fileName: string } | null> {
  const locale = input.locale ?? "en-IN";
  const employee = await loadEmployee(access, input.employeeId);
  if (!employee) return null;
  const labels = documentLabels(locale);
  const t = labels.record;
  const identity = await loadCompanyIdentity(access, { legalEntityId: employee.legal_entity_id, locale });
  const education = Array.isArray(employee.metadata?.education) ? (employee.metadata.education as Array<Record<string, unknown>>) : [];
  const institute = text((education.find((item) => item.isHighest === true) ?? education[0])?.institute);
  const facts = recordFacts(recordKind(input.title), { code: input.code, issuedOn: input.issuedOn, expiresOn: input.expiresOn }, {
    panNumber: text(employee.pan_number), aadhaarLast4: text(employee.aadhaar_last4), passportLast4: text(employee.passport_number_last4),
    visaLast4: text(employee.visa_number_last4), workPermitNumber: text(employee.work_permit_number),
    passportIssuedOn: employee.passport_issue_date, passportExpiresOn: employee.passport_expiry_date, passportCountry: country(text(employee.passport_issuing_country), locale),
    visaIssuedOn: employee.visa_issue_date, visaExpiresOn: employee.visa_expiry_date, visaCountry: country(text(employee.visa_issuing_country), locale),
    workPermitExpiresOn: employee.work_permit_expiry_date, institute,
  });
  const verification = VERIFICATION_LABEL[(input.verification ?? "").toLowerCase()];
  const name = [employee.first_name, employee.last_name].filter(Boolean).join(" ");
  const rows = [
    { label: t.documentType, value: text(input.type) },
    { label: t.title, value: text(input.title) },
    { label: labels.payslip.employeeName, value: text(name) },
    { label: labels.payslip.employeeCode, value: text(employee.employee_code) },
    { label: t.company, value: text(identity.legalName) ?? text(employee.employer) },
    { label: t.number, value: facts.number },
    { label: t.issuedOn, value: dateText(facts.issuedOn, locale) },
    { label: t.validUntil, value: dateText(facts.expiresOn, locale) },
    { label: t.issuedBy, value: facts.issuer },
    { label: t.verification, value: verification ? t[verification] : null },
    { label: t.recordedOn, value: dateText(input.uploadedAt, locale) },
  ].filter((row): row is { label: string; value: string } => Boolean(row.value));
  const bytes = renderRecordPdf({ identity, title: input.title, rows, masked: Boolean(facts.number), generatedOn: dateText(new Date().toISOString(), locale), locale });
  return { bytes, fileName: recordFileName(input.title) };
}
