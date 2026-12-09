import "server-only";

import { sqlClient } from "@/lib/db";
import { UPLOAD_SOURCES, planDocumentFile, type FilePlan } from "@/lib/documents/file-plan";
import { storedFileName } from "@/lib/documents/file-types";
import { maskTail, renderBrandedPayslip } from "@/lib/documents/payslip-layout";
import { loadCompanyIdentity } from "@/server/documents/company-identity";
import { renderDocumentRecord, renderLibraryDocument } from "@/server/documents/runtime-render";
import { listComponents } from "@/server/payroll/components";
import { buildPayslipLines } from "@/server/payroll/payslips";
import { tenantTx, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { fileStore, readVersionFile } from "@/server/storage";

/**
 * The file behind a document, for every screen that opens or downloads one (the document library and the employee
 * document vault). The rule is `planDocumentFile`: a file a person uploaded is served exactly as stored (whether or not
 * the path it came through stamped a source); everything the system holds is drawn now from the database, so its bytes
 * need not be kept. Callers check who may read the
 * document and write the audit entry; this module only produces the file.
 */

export type DocumentFile = { bytes: Uint8Array; mime: string; fileName: string };

/** What the file is produced from. `source` is documents.attributes.source as stored, null when none is recorded. */
export type FileSubject = {
  id: string; title: string; code: string | null; type: string | null; source: string | null;
  employeeId: string; employeeCode: string; employeeName: string; designation: string | null; department: string;
  issuedOn: string | null; expiresOn: string | null; uploadedAt: string; verification: string;
  isPayslip: boolean; hasStoredUpload: boolean; hasGeneratedCopy: boolean; isIssuedLetter: boolean;
};

/** Marks a version whose bytes the system generated in place of drawing them: it is never served as a person's upload. */
const GENERATED_VERSION_SOURCE = "db-sync-05d";

/** SQL condition (alias `x` by default): this version holds stored bytes that are not a generated copy. */
export function storedUploadCondition(alias = "x"): string {
  return `(${alias}.attributes ? 'content_base64' or ${alias}.attributes ? 'object_key') and not (${alias}.attributes ? 'template')`
    + ` and coalesce(${alias}.attributes->>'source', '') <> '${GENERATED_VERSION_SOURCE}'`;
}

/** SQL condition (alias `x` by default): this version is a copy the system generated (the mark stays after its bytes are dropped). */
export function generatedCopyCondition(alias = "x"): string {
  return `(${alias}.attributes ? 'template' or ${alias}.attributes->>'source' = '${GENERATED_VERSION_SOURCE}')`;
}

/** The upload sources as a SQL list, for conditions on documents.attributes->>'source'. */
export const UPLOAD_SOURCE_LIST = UPLOAD_SOURCES.map((source) => `'${source}'`).join(", ");

/** SQL: document `d` records no source (the secure upload and expense receipts file a person's document without one). */
const NO_SOURCE = `coalesce(d.attributes->>'source', '') = ''`;

/** SQL column: documents.attributes.source as stored, null when none is recorded. */
export const SOURCE_COLUMN = `nullif(d.attributes->>'source', '')`;

/** SQL column: the letters module issued document `d` (it links the document to its letter). */
export const ISSUED_LETTER_COLUMN = `(d.attributes ? 'letter_id')`;

/**
 * Lateral join `sv`: the newest version of document `d` holding stored bytes that are not a generated copy (metadata
 * only, never the bytes). Only documents that can be a person's upload are looked at (filed by a person, or with no
 * source on record), so the join costs nothing for records the system draws.
 */
export const STORED_UPLOAD_LATERAL = `left join lateral (select true as found, x.attributes->>'mime' as mime, x.attributes->>'file_name' as file_name,
      case when x.attributes->>'size_bytes' ~ '^[0-9]+$' then (x.attributes->>'size_bytes')::bigint end as size_bytes
    from document_versions x where x.tenant_id = d.tenant_id and x.document_id = d.id and (d.attributes->>'source' in (${UPLOAD_SOURCE_LIST}) or ${NO_SOURCE}) and ${storedUploadCondition("x")}
    order by x.created_at desc limit 1) sv on true`;

/**
 * Lateral join `gc`: the system generated a copy of document `d`. Asked only of a document with no source on record,
 * where it tells a record the system holds from a file a person filed through an upload path that stamps no source.
 */
export const GENERATED_COPY_LATERAL = `left join lateral (select true as found from document_versions x
    where x.tenant_id = d.tenant_id and x.document_id = d.id and ${NO_SOURCE} and ${generatedCopyCondition("x")} limit 1) gc on true`;

/** Lateral join `p`: the payslip document `d` is (linked by document id, or a record titled "Payslip ..." without a link: the employee's latest). */
export const PAYSLIP_LATERAL = `left join lateral (select x.id from payslips x left join payroll_run_employees xr on xr.tenant_id = x.tenant_id and xr.id = x.payroll_run_employee_id
    where x.tenant_id = d.tenant_id and (x.document_id = d.id or (d.attributes->>'title' ~* '^payslip' and xr.employee_id = d.employee_id))
    order by (x.document_id = d.id) desc nulls last, x.created_at desc limit 1) p on true`;

const NO_FILE = "No file is stored for this record.";
const NO_PAYROLL_RUN = "This payslip has no payroll run on record, so there is no copy to open.";

function notFound(message: string): never {
  throw new HttpError({ status: 404, code: "NOT_FOUND", message });
}

export const planFor = (subject: Pick<FileSubject, "source" | "title" | "isPayslip" | "hasStoredUpload" | "hasGeneratedCopy" | "isIssuedLetter">): FilePlan =>
  planDocumentFile({
    source: subject.source, title: subject.title, isPayslip: subject.isPayslip,
    hasStoredUpload: subject.hasStoredUpload, hasGeneratedCopy: subject.hasGeneratedCopy, isIssuedLetter: subject.isIssuedLetter,
  });

/** Produces the document's file, or 404 when there is none (an upload whose file is gone, a payslip record with no payroll run). */
export async function produceDocumentFile(access: Access, subject: FileSubject): Promise<DocumentFile> {
  const plan = planFor(subject);
  switch (plan.via) {
    case "stored":
      return readStoredUpload(access, subject);
    case "payslip":
      return (await renderPayslipForDocument(access, subject.id, subject)) ?? notFound(NO_PAYROLL_RUN);
    case "template": {
      const drawn = await renderLibraryDocument(access, { id: subject.id, title: subject.title, employeeId: subject.employeeId, issuedOn: subject.issuedOn, uploadedAt: subject.uploadedAt });
      return drawn ? { bytes: drawn.bytes, mime: "application/pdf", fileName: drawn.fileName } : notFound(NO_FILE);
    }
    case "record": {
      const drawn = await renderDocumentRecord(access, {
        id: subject.id, title: subject.title, employeeId: subject.employeeId, issuedOn: subject.issuedOn, uploadedAt: subject.uploadedAt,
        type: subject.type, code: subject.code, expiresOn: subject.expiresOn, verification: subject.verification,
      });
      return drawn ? { bytes: drawn.bytes, mime: "application/pdf", fileName: drawn.fileName } : notFound(NO_FILE);
    }
    case "none":
      return notFound(plan.reason === "payslip_without_run" ? NO_PAYROLL_RUN : NO_FILE);
    default: {
      const unreachable: never = plan;
      return unreachable;
    }
  }
}

type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined || value === "" ? null : String(value));

/** The newest version holding the person's upload, exactly as stored. A generated copy filed over it is passed by. */
async function readStoredUpload(access: Access, subject: FileSubject): Promise<DocumentFile> {
  const [versions] = await tenantTx(access, [
    sqlClient.query(`select x.attributes->>'content_base64' as content, x.attributes->>'object_key' as object_key, x.attributes->>'mime' as mime,
        x.attributes->>'file_name' as file_name, x.attributes->>'scan' as scan
      from document_versions x where x.tenant_id = $1::uuid and x.document_id = $2::uuid and ${storedUploadCondition("x")}
      order by x.created_at desc limit 1`, [access.tenantId, subject.id]),
  ]);
  const version = (versions as Row[])[0];
  if (!version) notFound(NO_FILE);
  if (version.scan && version.scan !== "available") throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "This file has not passed its check yet." });
  const bytes = await readVersionFile(fileStore(), access.tenantId, { object_key: str(version.object_key), content_base64: str(version.content) });
  if (!bytes) notFound(NO_FILE);
  // An upload path that records no file name is served under the document's title, with the extension of its type.
  return { bytes, mime: str(version.mime) ?? "application/octet-stream", fileName: storedFileName(str(version.file_name), subject.title, str(version.mime)) };
}

type PayslipSubject = Pick<FileSubject, "title" | "code" | "employeeId" | "employeeName" | "employeeCode" | "designation" | "department">;

/** A payslip is generated from its payroll run, so its copy is rendered from the run's figures on the company's own template. */
export async function renderPayslipForDocument(access: Access, id: string, document: PayslipSubject): Promise<DocumentFile | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`select p.attributes as slip, p.payroll_run_employee_id as run_employee_id,
        coalesce(r.currency, s.currency, t.default_currency, 'INR') as currency, coalesce(s.locale, 'en-IN') as locale,
        e.legal_entity_id as legal_entity_id, coalesce(lc.attributes->>'name', e.location) as location, coalesce(dp.attributes->>'name', e.department) as department_name, e.joining_date::text as joining_date, e.bank_name, e.bank_account_no, e.pan_number, e.uan, e.esic_number,
        pre.attributes->>'pay_days' as pay_days, pre.attributes->>'lop_days' as lop_days
      from payslips p join tenants t on t.id = p.tenant_id left join tenant_settings s on s.tenant_id = t.id
      left join payroll_run_employees pre on pre.id = p.payroll_run_employee_id and pre.tenant_id = p.tenant_id
      left join employees e on e.id = pre.employee_id and e.tenant_id = p.tenant_id
      left join departments dp on dp.tenant_id = e.tenant_id and dp.attributes->>'code' = e.department
      left join locations lc on lc.tenant_id = e.tenant_id and lc.attributes->>'code' = e.location
      left join payroll_runs r on r.id = pre.payroll_run_id and r.tenant_id = p.tenant_id
      where p.tenant_id = ${access.tenantId}
        and (p.document_id = ${id} or (${document.title} ~* '^payslip' and pre.employee_id = ${document.employeeId}))
      order by (p.document_id = ${id}) desc nulls last, p.created_at desc limit 1`,
  ]);
  const row = (rows as Array<{ slip: { period?: string; totals?: Record<string, number>; generated_at?: string }; run_employee_id: string | null; currency: string; locale: string; legal_entity_id: string | null; location: string | null; department_name: string | null; joining_date: string | null; bank_name: string | null; bank_account_no: string | null; pan_number: string | null; uan: string | null; esic_number: string | null; pay_days: string | null; lop_days: string | null }>)[0];
  if (!row) return null;
  // The component lines the run recorded, labelled and ordered by the pay component master.
  const breakdown = row.run_employee_id
    ? await (async () => {
        const [lineRows] = await tenantTx(access, [
          sqlClient`select pay_component_id, (attributes->>'code') as code, (attributes->>'kind') as kind, (attributes->>'amount_minor')::bigint as amount
            from payroll_lines where tenant_id = ${access.tenantId} and payroll_run_employee_id = ${row.run_employee_id} order by created_at`,
        ]);
        return buildPayslipLines(
          (lineRows as Array<{ pay_component_id: string | null; code: string | null; kind: string | null; amount: number | string | null }>).map((line) => ({
            componentId: line.pay_component_id, code: line.code ?? "", kind: line.kind ?? "earning", amountMinor: Number(line.amount ?? 0),
          })),
          await listComponents(access),
        );
      })()
    : null;
  const toLine = (line: { label: string; amountMinor: number }) => ({ label: line.label, amountMinor: line.amountMinor });
  const identity = await loadCompanyIdentity(access, { legalEntityId: row.legal_entity_id, locale: row.locale });
  const days = (value: string | null) => (value !== null && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null);
  const bytes = renderBrandedPayslip({
    identity,
    period: row.slip.period ?? null,
    employee: {
      name: document.employeeName, code: document.employeeCode, designation: document.designation, department: row.department_name ?? document.department, location: row.location,
      joiningDate: row.joining_date, bankName: row.bank_name, bankAccountMasked: maskTail(row.bank_account_no), panMasked: maskTail(row.pan_number), uan: row.uan, esiNumber: row.esic_number,
    },
    payDays: days(row.pay_days),
    lopDays: days(row.lop_days),
    currency: (row.currency || "INR").toUpperCase(),
    earnings: (breakdown?.earnings ?? []).map(toLine),
    deductions: (breakdown?.deductions ?? []).map(toLine),
    employerContributions: (breakdown?.informational ?? []).map(toLine),
    totals: { grossMinor: row.slip.totals?.gross_minor ?? null, deductionsMinor: row.slip.totals?.deductions_minor ?? null, netMinor: row.slip.totals?.net_minor ?? null },
    generatedAt: row.slip.generated_at ?? null,
    documentRef: document.code ?? id,
    locale: row.locale,
  });
  return { bytes, mime: "application/pdf", fileName: `${document.title.replace(/[^\w.-]+/g, "-")}.pdf` };
}
