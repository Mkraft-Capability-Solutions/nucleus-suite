import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { MAX_DOCUMENT_BYTES, detectFileKind, storedFileName } from "@/lib/documents/file-types";
import { canProduceFile, isUploadSource } from "@/lib/documents/file-plan";
import { GENERATED_COPY_LATERAL, ISSUED_LETTER_COLUMN, PAYSLIP_LATERAL, SOURCE_COLUMN, STORED_UPLOAD_LATERAL, UPLOAD_SOURCE_LIST, planFor, produceDocumentFile, type DocumentFile, type FileSubject } from "@/server/documents/document-file";
import { authorize } from "@/server/identity/authorization";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { discardFile, deleteVersionFile, fileStore, putVersionFile, storageLimits } from "@/server/storage";
import { assertWithinQuota } from "@/server/storage/quota";
import { loadUsage, usageReport } from "@/server/storage/usage";
import { classify, documentAccess, mayDelete, type DocumentAccess, type Reach } from "@/lib/documents/access";

export { classify, documentAccess, mayDelete, type DocumentAccess, type Reach };

/**
 * The document library: every employee document filed under company > department > person.
 *
 * Who sees what is decided here, from the caller's permissions:
 *   document.read / write / delete            everyone's documents (HR, administrators)
 *   document.self.read / write / delete       one's own documents only (needs a linked employee record)
 * A person may delete only documents they uploaded themselves; payslips stay with their payroll run.
 * Files are checked by their bytes on upload (see file-types.ts) and served only to those who may read them.
 * A file a person uploaded is kept and served as stored; everything else is drawn when it is opened (document-file.ts).
 */

function accessOf(access: Access): DocumentAccess {
  return documentAccess((permission) => authorize(access.context, { action: permission, resource: { tenantId: access.tenantId } }).allowed, access.context.employeeId);
}

function forbidden(message: string): never {
  throw new HttpError({ status: 403, code: "FORBIDDEN", message });
}

/* ------------------------------------------------------------------ */
/* Reads                                                               */
/* ------------------------------------------------------------------ */

export type LibraryDocument = {
  id: string;
  title: string;
  code: string | null;
  type: string;
  typeId: string | null;
  classification: string | null;
  employeeId: string;
  employeeCode: string;
  employeeName: string;
  designation: string | null;
  department: string;
  companyId: string;
  company: string;
  former: boolean;
  mime: string | null;
  sizeBytes: number | null;
  fileName: string | null;
  hasFile: boolean;
  uploadedAt: string;
  uploadedBy: string | null;
  source: "hr" | "self" | "system" | "record";
  verification: string;
  issuedOn: string | null;
  expiresOn: string | null;
  isPayslip: boolean;
  canDelete: boolean;
};

const NO_COMPANY = "No company recorded";
const NO_DEPARTMENT = "No department recorded";
const FORMER = `coalesce(lower(e.status), 'active') in ('separated', 'exited', 'relieved', 'archived', 'inactive')`;

const LIBRARY_SELECT = `
  select d.id, coalesce(nullif(d.attributes->>'title', ''), d.attributes->>'code', 'Untitled document') as title, d.attributes->>'code' as code,
    coalesce(dt.attributes->>'name', 'Other') as type, dt.id as type_id, d.attributes->>'classification' as classification,
    e.id as employee_id, e.employee_code, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as employee_name,
    nullif(trim(e.designation), '') as designation, coalesce(nullif(trim(e.department), ''), '${NO_DEPARTMENT}') as department,
    coalesce(le.id::text, 'none') as company_id, coalesce(le.legal_name, '${NO_COMPANY}') as company, ${FORMER} as former,
    -- The file of a person's upload, described from the version that holds it; a drawn file has no stored size or name.
    sv.mime as stored_mime, sv.size_bytes as stored_size, sv.file_name as stored_file_name, coalesce(sv.found, false) as has_stored,
    -- What tells a person's upload that carries no source from a record the system holds.
    ${SOURCE_COLUMN} as raw_source, coalesce(gc.found, false) as has_generated, ${ISSUED_LETTER_COLUMN} as is_letter,
    coalesce(v.created_at, d.created_at)::text as uploaded_at,
    case when ue.id is not null then trim(coalesce(ue.first_name, '') || ' ' || coalesce(ue.last_name, '')) else d.attributes->>'uploaded_by_name' end as uploaded_by,
    case when p.id is not null then 'system' when d.attributes->>'source' in (${UPLOAD_SOURCE_LIST}) then d.attributes->>'source' else 'record' end as source,
    d.attributes->>'uploaded_by_employee' as uploaded_by_employee,
    coalesce(d.attributes->>'verification', d.attributes->>'scan', 'pending') as verification,
    coalesce(d.attributes->>'issued_on', d.attributes->>'issued_at') as issued_on,
    coalesce(ex.expires_on, d.attributes->>'expires_at') as expires_on,
    p.id is not null as is_payslip
  from documents d
  join employees e on e.tenant_id = d.tenant_id and e.id = d.employee_id
  left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
  left join document_types dt on dt.tenant_id = d.tenant_id and dt.id = d.document_type_id
  left join lateral (select x.created_at, x.attributes from document_versions x where x.tenant_id = d.tenant_id and x.document_id = d.id order by x.created_at desc limit 1) v on true
  left join lateral (select x.attributes->>'expires_on' as expires_on from document_expiries x where x.tenant_id = d.tenant_id and x.document_id = d.id order by x.created_at desc limit 1) ex on true
  ${STORED_UPLOAD_LATERAL}
  ${GENERATED_COPY_LATERAL}
  ${PAYSLIP_LATERAL}
  left join employees ue on ue.tenant_id = d.tenant_id and ue.id::text = d.attributes->>'uploaded_by_employee'
  where d.tenant_id = $1::uuid and d.record_status <> 'deleted'`;

type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined || value === "" ? null : String(value));

/** What the file endpoints produce the file from: the row's own facts, with the source exactly as stored. */
function toSubject(row: Row): FileSubject {
  return {
    id: String(row.id), title: String(row.title), code: str(row.code), type: row.type_id ? String(row.type) : null, source: str(row.raw_source),
    employeeId: String(row.employee_id), employeeCode: String(row.employee_code), employeeName: String(row.employee_name), designation: str(row.designation),
    department: String(row.department), issuedOn: str(row.issued_on), expiresOn: str(row.expires_on), uploadedAt: String(row.uploaded_at),
    verification: String(row.verification), isPayslip: Boolean(row.is_payslip), hasStoredUpload: Boolean(row.has_stored),
    hasGeneratedCopy: Boolean(row.has_generated), isIssuedLetter: Boolean(row.is_letter),
  };
}

function toDocument(row: Row, rights: DocumentAccess): LibraryDocument {
  // One rule decides the file for the list and for the file endpoint: a list never offers what cannot be produced.
  const plan = planFor(toSubject(row));
  const stored = plan.via === "stored";
  const source = str(row.source);
  const document = {
    id: String(row.id), title: String(row.title), code: str(row.code), type: String(row.type), typeId: str(row.type_id), classification: str(row.classification),
    employeeId: String(row.employee_id), employeeCode: String(row.employee_code), employeeName: String(row.employee_name), designation: str(row.designation),
    department: String(row.department), companyId: String(row.company_id), company: String(row.company), former: Boolean(row.former),
    // A stored upload is described by its own version; a drawn file is a PDF with no stored size or name.
    mime: stored ? str(row.stored_mime) : canProduceFile(plan) ? "application/pdf" : null,
    sizeBytes: stored && row.stored_size !== null && row.stored_size !== undefined ? Number(row.stored_size) : null,
    // A stored file always has a name to show (its own, or the title it is served under), so it is never taken for a drawn copy.
    fileName: stored ? storedFileName(str(row.stored_file_name), String(row.title), str(row.stored_mime)) : null, hasFile: canProduceFile(plan),
    uploadedAt: String(row.uploaded_at), uploadedBy: str(row.uploaded_by), source: (source === "system" || isUploadSource(source) ? source : "record") as LibraryDocument["source"],
    verification: String(row.verification), issuedOn: str(row.issued_on), expiresOn: str(row.expires_on), isPayslip: Boolean(row.is_payslip),
  };
  return { ...document, canDelete: mayDelete(rights.delete, { employeeId: document.employeeId, source: document.source, uploadedBy: str(row.uploaded_by_employee), isPayslip: document.isPayslip }, rights.employeeId) };
}

export const listFiltersSchema = z.object({
  company: z.string().max(80).optional(),
  department: z.string().max(120).optional(),
  employee: z.guid().optional(),
  type: z.guid().optional(),
  search: z.string().max(80).optional(),
});

export async function listLibrary(access: Access, filters: z.infer<typeof listFiltersSchema>): Promise<{ documents: LibraryDocument[]; truncated: boolean }> {
  const rights = accessOf(access);
  if (!rights.read) forbidden("Your role cannot open documents.");
  const limit = 1000;
  const search = filters.search?.trim() ? `%${filters.search.trim().replace(/[%_\\]/g, "")}%` : null;
  const [rows] = await tenantTx(access, [
    sqlClient.query(`${LIBRARY_SELECT}
        and ($2::uuid is null or e.id = $2::uuid)
        and ($3::text is null or coalesce(le.id::text, 'none') = $3::text)
        and ($4::text is null or coalesce(nullif(trim(e.department), ''), '${NO_DEPARTMENT}') = $4::text)
        and ($5::uuid is null or e.id = $5::uuid)
        and ($6::uuid is null or dt.id = $6::uuid)
        and ($7::text is null or (coalesce(d.attributes->>'title', '') || ' ' || coalesce(d.attributes->>'code', '') || ' ' || coalesce(dt.attributes->>'name', '') || ' '
          || e.employee_code || ' ' || coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '') || ' ' || coalesce(v.attributes->>'file_name', '')) ilike $7::text)
      order by coalesce(v.created_at, d.created_at) desc, d.id
      limit ${limit + 1}`,
    [access.tenantId, rights.read === "self" ? rights.employeeId : null, filters.company ?? null, filters.department ?? null, filters.employee ?? null, filters.type ?? null, search]),
  ]);
  const list = rows as Row[];
  return { documents: list.slice(0, limit).map((row) => toDocument(row, rights)), truncated: list.length > limit };
}

export type LibraryTree = {
  reach: { read: Reach; write: Reach; delete: Reach };
  me: string | null;
  companies: Array<{
    id: string; name: string; documents: number; people: number;
    departments: Array<{ name: string; documents: number; people: number; employees: Array<{ id: string; code: string; name: string; designation: string | null; former: boolean; documents: number }> }>;
  }>;
  types: Array<{ id: string; name: string }>;
};

/** The folders: companies, their departments and the people in each, with document counts. */
export async function libraryTree(access: Access): Promise<LibraryTree> {
  const rights = accessOf(access);
  if (!rights.read) forbidden("Your role cannot open documents.");
  const [rows, types] = await tenantTx(access, [
    sqlClient.query(`
      select coalesce(le.id::text, 'none') as company_id, coalesce(le.legal_name, '${NO_COMPANY}') as company,
        coalesce(nullif(trim(e.department), ''), '${NO_DEPARTMENT}') as department,
        e.id, e.employee_code, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as name, nullif(trim(e.designation), '') as designation,
        ${FORMER} as former, count(d.id)::int as documents
      from employees e
      left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
      left join documents d on d.tenant_id = e.tenant_id and d.employee_id = e.id and d.record_status <> 'deleted'
      where e.tenant_id = $1::uuid and ($2::uuid is null or e.id = $2::uuid)
      group by 1, 2, 3, e.id
      order by 2, 3, ${FORMER}, 6`, [access.tenantId, rights.read === "self" ? rights.employeeId : null]),
    sqlClient.query(`select id, coalesce(attributes->>'name', attributes->>'code') as name from document_types
      where tenant_id = $1::uuid and coalesce(attributes->>'code', '') <> 'PAYSLIP' order by 2`, [access.tenantId]),
  ]);
  const companies = new Map<string, LibraryTree["companies"][number]>();
  for (const row of rows as Row[]) {
    const companyId = String(row.company_id);
    const company = companies.get(companyId) ?? { id: companyId, name: String(row.company), documents: 0, people: 0, departments: [] };
    let department = company.departments.find((entry) => entry.name === String(row.department));
    if (!department) { department = { name: String(row.department), documents: 0, people: 0, employees: [] }; company.departments.push(department); }
    const count = Number(row.documents);
    department.employees.push({ id: String(row.id), code: String(row.employee_code), name: String(row.name), designation: str(row.designation), former: Boolean(row.former), documents: count });
    department.documents += count; department.people += 1; company.documents += count; company.people += 1;
    companies.set(companyId, company);
  }
  return {
    reach: { read: rights.read, write: rights.write, delete: rights.delete }, me: rights.employeeId,
    companies: [...companies.values()],
    types: (types as Row[]).map((row) => ({ id: String(row.id), name: String(row.name) })),
  };
}

/* ------------------------------------------------------------------ */
/* Upload                                                              */
/* ------------------------------------------------------------------ */

export const uploadSchema = z.object({
  employeeId: z.guid(),
  documentTypeId: z.guid(),
  title: z.string().trim().min(1, "Give the document a title.").max(200),
  documentNumber: z.string().trim().max(60).optional(),
  issuedOn: z.iso.date().optional(),
  expiresOn: z.iso.date().optional(),
  fileName: z.string().trim().min(1).max(200),
  contentBase64: z.string().min(1).max(Math.ceil((MAX_DOCUMENT_BYTES * 4) / 3) + 8),
});

export async function uploadToLibrary(access: Access, input: z.infer<typeof uploadSchema>, requestId: string) {
  const rights = accessOf(access);
  if (!rights.write) forbidden("Your role cannot upload documents.");
  if (rights.write === "self" && input.employeeId !== rights.employeeId) forbidden("You can upload documents to your own folder only.");
  const bytes = new Uint8Array(Buffer.from(input.contentBase64, "base64"));
  if (bytes.length === 0) throw new HttpError({ status: 422, code: "VALIDATION_FAILED", message: "The file is empty." });
  if (bytes.length > MAX_DOCUMENT_BYTES) throw new HttpError({ status: 413, code: "PAYLOAD_TOO_LARGE", message: "Files are limited to 10 MB." });
  assertWithinQuota(bytes.length, await loadUsage(access, input.employeeId), storageLimits());
  const kind = detectFileKind(bytes, input.fileName);
  if (!kind) throw new HttpError({ status: 415, code: "UNSUPPORTED_MEDIA_TYPE", message: "This file type is not accepted. Upload a PDF, an image (PNG, JPEG, WebP), a Word or Excel file, or plain text." });
  const today = new Date().toISOString().slice(0, 10);
  if (input.issuedOn && input.issuedOn > today) throw new HttpError({ status: 422, code: "INVALID_DATES", message: "The issue date cannot be in the future." });
  if (input.expiresOn && input.issuedOn && input.expiresOn <= input.issuedOn) throw new HttpError({ status: 422, code: "INVALID_DATES", message: "The expiry date must be after the issue date." });

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const [people, types, duplicates, uploader] = await tenantTx(access, [
    sqlClient`select id from employees where tenant_id = ${access.tenantId} and id = ${input.employeeId} limit 1`,
    sqlClient`select id, coalesce(attributes->>'name', attributes->>'code') as name, attributes->>'code' as code from document_types where tenant_id = ${access.tenantId} and id = ${input.documentTypeId} limit 1`,
    sqlClient`select d.attributes->>'title' as title from documents d join document_versions v on v.tenant_id = d.tenant_id and v.document_id = d.id
      where d.tenant_id = ${access.tenantId} and d.employee_id = ${input.employeeId} and d.record_status <> 'deleted' and v.attributes->>'sha256' = ${sha256} limit 1`,
    sqlClient`select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) as name from employees where tenant_id = ${access.tenantId} and id = ${rights.employeeId ?? null} limit 1`,
  ]);
  if (!(people as Row[]).length) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "That employee was not found." });
  const type = (types as Row[])[0];
  if (!type) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "That document type was not found." });
  if (type.code === "PAYSLIP") throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "Payslips are issued by payroll, not uploaded." });
  const duplicate = (duplicates as Row[])[0];
  if (duplicate) throw new HttpError({ status: 409, code: "DUPLICATE", message: `This file is already filed for this person as "${String(duplicate.title)}".` });

  const id = randomUUID();
  const source = rights.write === "all" && input.employeeId !== rights.employeeId ? "hr" : rights.write === "all" ? "hr" : "self";
  const uploadedByName = (uploader as Row[])[0]?.name ? String((uploader as Row[])[0]!.name) : "Administrator";
  const attributes = {
    title: input.title, code: input.documentNumber || null, classification: classify(String(type.name)), issued_on: input.issuedOn ?? null, expires_at: input.expiresOn ?? null,
    // A document HR files is accepted as filed; one a person files about themselves waits for HR to verify it.
    verification: source === "hr" ? "verified" : "pending", source, uploaded_by_user: access.context.actorUserId, uploaded_by_employee: rights.employeeId, uploaded_by_name: uploadedByName, current_version: 1,
  };
  const versionId = randomUUID();
  const store = fileStore();
  // The bytes go to the bucket first; if the metadata transaction fails the object is removed again.
  const stored = await putVersionFile(store, { tenantId: access.tenantId, documentId: id, versionId }, bytes, kind.mime);
  try {
  await tenantTx(access, [
    sqlClient`insert into documents (id, tenant_id, document_type_id, employee_id, attributes) values (${id}, ${access.tenantId}, ${input.documentTypeId}, ${input.employeeId}, ${JSON.stringify(attributes)}::jsonb)`,
    sqlClient`insert into document_versions (id, tenant_id, document_id, attributes) values (${versionId}, ${access.tenantId}, ${id}, ${JSON.stringify({
      version: 1, title: input.title, file_name: input.fileName, mime: kind.mime, scan: "available", scan_method: "file-signature",
      ...stored, expires_at: input.expiresOn ?? null,
    })}::jsonb)`,
    sqlClient`insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'document.upload', 'document', ${id},
        ${source === "self" ? "Uploaded to own folder" : "Uploaded to the employee's folder"}, ${JSON.stringify({ title: input.title, type: type.name, file_name: input.fileName, size_bytes: bytes.length, sha256 })}::jsonb, ${uuidOrNull(requestId)}::uuid)`,
  ]);
  } catch (error) {
    await discardFile(store, access.tenantId, stored);
    throw error;
  }
  return { id, title: input.title, mime: kind.mime, sizeBytes: bytes.length, verification: attributes.verification };
}

/* ------------------------------------------------------------------ */
/* Read a file, delete                                                 */
/* ------------------------------------------------------------------ */

async function loadOne(access: Access, id: string, rights: DocumentAccess) {
  const [rows] = await tenantTx(access, [sqlClient.query(`${LIBRARY_SELECT} and d.id = $2::uuid limit 1`, [access.tenantId, id])]);
  const row = (rows as Row[])[0];
  if (!row) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The document was not found." });
  const document = toDocument(row, rights);
  return { document, uploadedBy: str(row.uploaded_by_employee), subject: toSubject(row) };
}

/** The facts a document's file is produced from, for a caller that has already checked who may read it (the employee vault's signed link). */
export async function loadFileSubject(access: Access, documentId: string): Promise<FileSubject | null> {
  const [rows] = await tenantTx(access, [sqlClient.query(`${LIBRARY_SELECT} and d.id = $2::uuid limit 1`, [access.tenantId, documentId])]);
  const row = (rows as Row[])[0];
  return row ? toSubject(row) : null;
}

export async function readLibraryFile(access: Access, id: string, intent: "view" | "download", requestId: string): Promise<DocumentFile> {
  const rights = accessOf(access);
  if (!rights.read) forbidden("Your role cannot open documents.");
  const { document, subject } = await loadOne(access, id, rights);
  if (rights.read === "self" && document.employeeId !== rights.employeeId) forbidden("You can open your own documents only.");

  // A person's upload is served exactly as stored; everything the system holds is drawn now from the database.
  const file = await produceDocumentFile(access, subject);
  await tenantTx(access, [
    sqlClient`insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, ${intent === "download" ? "document.download" : "document.view"}, 'document', ${id},
        ${intent === "download" ? "Downloaded from the document library" : "Opened in the document library"}, ${uuidOrNull(requestId)}::uuid)`,
  ]);
  return file;
}

export const deleteSchema = z.object({ reason: z.string().trim().max(300).optional() });

export async function deleteFromLibrary(access: Access, id: string, reason: string | undefined, requestId: string) {
  const rights = accessOf(access);
  const { document } = await loadOne(access, id, rights);
  if (rights.read === "self" && document.employeeId !== rights.employeeId) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The document was not found." });
  if (document.isPayslip) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "Payslips stay with their payroll run and cannot be deleted here." });
  if (!document.canDelete) forbidden(rights.delete === "self" ? "You can delete only documents you uploaded yourself." : "Your role cannot delete documents.");
  const now = new Date().toISOString();
  const [objects] = await tenantTx(access, [
    sqlClient`select attributes->>'object_key' as object_key from document_versions where tenant_id = ${access.tenantId} and document_id = ${id} and attributes ? 'object_key'`,
  ]);
  await tenantTx(access, [
    sqlClient`update documents set record_status = 'deleted', updated_at = now(),
        attributes = attributes || ${JSON.stringify({ deleted_at: now, deleted_by_user: access.context.actorUserId, deletion_reason: reason || null })}::jsonb
      where tenant_id = ${access.tenantId} and id = ${id}`,
    // The file itself is removed; the record of what was filed, and by whom, stays for the audit trail.
    // The object key is kept as `pending_object_delete` until the object is really gone, so a failed delete can be retried.
    sqlClient`update document_versions set updated_at = now(),
        attributes = (attributes - 'content_base64' - 'object_key') || ${JSON.stringify({ purged_at: now })}::jsonb
          || case when attributes ? 'object_key' then jsonb_build_object('pending_object_delete', attributes->'object_key') else '{}'::jsonb end
      where tenant_id = ${access.tenantId} and document_id = ${id}`,
    sqlClient`insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'document.delete', 'document', ${id},
        ${reason || "Deleted from the document library"}, ${JSON.stringify({ title: document.title, employee: document.employeeCode })}::jsonb, ${uuidOrNull(requestId)}::uuid)`,
  ]);
  // The metadata is committed first; an object that fails to delete is retried by the purge scan, never left readable.
  for (const row of objects as Row[]) {
    try {
      await deleteVersionFile(fileStore(), access.tenantId, { object_key: str(row.object_key) });
      await tenantTx(access, [sqlClient`update document_versions set attributes = attributes - 'pending_object_delete' where tenant_id = ${access.tenantId} and document_id = ${id} and attributes->>'pending_object_delete' = ${str(row.object_key) ?? ""}`]);
    } catch (error) {
      console.warn("[documents.library] object delete deferred", { id, reason: (error as Error).name });
    }
  }
  return { id, deleted: true };
}

/* ------------------------------------------------------------------ */
/* Storage usage                                                       */
/* ------------------------------------------------------------------ */

export const storageUsageQuerySchema = z.object({ employeeId: z.guid().optional() });

/** Used / limit bytes for one employee and, for callers who see everyone's documents, for the tenant. */
export async function getStorageUsage(access: Access, query: z.infer<typeof storageUsageQuerySchema>) {
  const rights = accessOf(access);
  const reach = rights.write ?? rights.read;
  if (!reach) forbidden("Your role cannot open documents.");
  const employeeId = query.employeeId ?? rights.employeeId;
  if (!employeeId) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Choose an employee.", details: [{ field: "employeeId", issue: "required" }] });
  if (reach === "self" && employeeId !== rights.employeeId) forbidden("You can see the storage of your own folder only.");
  const report = await usageReport(access, employeeId);
  return {
    employeeId,
    employee: report.employee,
    tenant: reach === "all" ? report.tenant : null,
    maxFileBytes: storageLimits().maxFileBytes,
  };
}
