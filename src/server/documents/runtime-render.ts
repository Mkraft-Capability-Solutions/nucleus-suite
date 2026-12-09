import "server-only";

import { sqlClient } from "@/lib/db";
import { documentLabels, fill } from "@/lib/documents/labels";
import { renderLetterPdf } from "@/lib/documents/letter-layout";
import { renderResumePdf, type ResumeEducation, type ResumeRole } from "@/lib/documents/resume-layout";
import { loadCompanyIdentity } from "@/server/documents/company-identity";
import { renderEmployeeLetterPdf } from "@/server/letters/service";
import type { HrLetterType } from "@/server/letters/render";
import { tenantTx, type Access } from "@/server/platform/access";

/** What a library record is, read from its title: the document is drawn from the database at view time in that template. */
export type RuntimeKind = { kind: "letter"; letterType: HrLetterType } | { kind: "acknowledgement" } | { kind: "resume" };

const LETTER_TITLES: Array<[RegExp, HrLetterType]> = [
  [/\boffer\b/i, "offer"], [/\bappointment\b/i, "appointment"], [/\bconfirmation\b/i, "confirmation"], [/\bexperience\b/i, "experience"],
  [/\breliev/i, "relieving"], [/\btransfer\b/i, "transfer"], [/increment|salary revision|promotion/i, "increment"], [/no[\s-]?dues/i, "no_dues"],
];

export function runtimeKind(title: string): RuntimeKind | null {
  if (/resume|curriculum|\bcv\b/i.test(title)) return { kind: "resume" };
  if (/policy|acknowledg|code of conduct/i.test(title)) return { kind: "acknowledgement" };
  for (const [pattern, letterType] of LETTER_TITLES) if (pattern.test(title)) return { kind: "letter", letterType };
  return null;
}

type EmployeeRow = {
  id: string; first_name: string | null; last_name: string | null; employee_code: string | null; designation: string | null;
  department: string | null; location: string | null; joining_date: string | null; date_of_birth: string | null; nationality: string | null;
  work_email: string | null; legal_entity_id: string | null; employer: string | null; metadata: Record<string, unknown> | null;
  mobile: string | null; personal_email: string | null;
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
    select effective_from::text as effective_from, legal_entity_name, designation, department, location, movement_type
    from employee_job_history where tenant_id = ${access.tenantId} and employee_id = ${employee.id} order by effective_from desc limit 12`]);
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

async function renderAcknowledgement(access: Access, employee: EmployeeRow, issuedAt: string | null, documentId: string, locale: string): Promise<Uint8Array> {
  const labels = documentLabels(locale);
  const identity = await loadCompanyIdentity(access, { legalEntityId: employee.legal_entity_id, locale });
  const issued = issuedAt ?? employee.joining_date ?? new Date().toISOString();
  const date = dateText(issued, locale) ?? issued.slice(0, 10);
  const name = [employee.first_name, employee.last_name].filter(Boolean).join(" ");
  return renderLetterPdf({
    identity, locale, dateText: date, generatedOn: dateText(new Date().toISOString(), locale),
    reference: `POL/${issued.slice(0, 4)}/${documentId.slice(0, 8).toUpperCase()}`,
    addressee: [name + (employee.employee_code ? ` (${employee.employee_code})` : ""), employee.designation, employee.department].filter((part): part is string => Boolean(text(part))),
    subject: labels.acknowledgement.subject,
    salutationName: name || null,
    body: fill(labels.acknowledgement.body, { company: identity.legalName || employee.employer || "", date }),
    signatoryName: null, signatoryDesignation: null,
  });
}

/** The document drawn now from the database in its template, or null when the record is not one generated from data. */
export async function renderLibraryDocument(access: Access, input: { id: string; title: string; employeeId: string; issuedOn: string | null; uploadedAt: string | null; locale?: string }): Promise<{ bytes: Uint8Array; fileName: string } | null> {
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
