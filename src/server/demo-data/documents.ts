import { randomUUID } from "node:crypto";
import { missingText } from "@/lib/display/missing";
import { s3Config } from "@/server/storage/config";
import { putVersionFile } from "@/server/storage/files";
import { S3FileStore } from "@/server/storage/s3-store";
import { type Db, exec, one, rows } from "./db";
import type { DemoOptions } from "./options";
import { renderPdf, type PdfLine } from "./pdf";
import type { ReportBuilder } from "./report";
import type { CreatedEmployee, TenantRow } from "./seed";
import { demoTag } from "./tags";

type Category = "CONTRACT" | "TRANSFER_ORDER" | "VISA" | "WORK_PERMIT" | "OTHER";
const demoStore = () => { const config = s3Config(); return config ? new S3FileStore(config) : null; };

/** Documents per multi-row insert: keeps each statement well inside the bind-parameter and packet limits. */
const DOCUMENT_CHUNK = 500;

type Kind = DemoOptions["documents"][number];
type DocSpec = { category: Category; title: string; fileName: string; lines: PdfLine[]; expiry: string | null };

const CATEGORY_NAMES: Record<Category, string> = { CONTRACT: "Contract", TRANSFER_ORDER: "Transfer order", VISA: "Visa", WORK_PERMIT: "Work permit", OTHER: "Other" };
const money = (minor: number, currency: string) => new Intl.NumberFormat("en", { style: "currency", currency }).format(minor / 100);

function specs(kind: Kind, e: CreatedEmployee, company: string): DocSpec[] {
  const who = `${e.first} ${e.last}`;
  const head: PdfLine[] = [{ text: company, bold: true }, { text: `Employee: ${who} (${e.code})` }, { text: `Designation: ${e.designation}, ${e.departmentName}` }, { text: "" }];
  const stamp: PdfLine = { text: "Generated demo document. Fictitious person and values; not valid for any purpose.", size: 9 };
  const file = (slug: string) => `${e.code}-${slug}.pdf`;
  switch (kind) {
    case "offer": return [{ category: "CONTRACT", title: `Offer letter - ${who}`, fileName: file("offer-letter"), expiry: null, lines: [...head, { text: `We are pleased to offer you the position of ${e.designation}.` }, { text: `Monthly basic pay: ${money(e.basicMinor, e.currency)}` }, { text: `Proposed joining date: ${e.joining}` }, stamp] }];
    case "appointment": return [{ category: "CONTRACT", title: `Appointment letter - ${who}`, fileName: file("appointment-letter"), expiry: null, lines: [...head, { text: `Appointed with effect from ${e.joining}.` }, { text: "Probation: six months from the date of joining." }, stamp] }];
    case "confirmation": return [{ category: "CONTRACT", title: `Confirmation letter - ${who}`, fileName: file("confirmation-letter"), expiry: null, lines: [...head, { text: "Your services are confirmed on completion of probation." }, stamp] }];
    case "payslips": return [{ category: "OTHER", title: `Payslip - ${who}`, fileName: file("payslip"), expiry: null, lines: [...head, { text: `Basic: ${money(e.basicMinor, e.currency)}` }, { text: `Pay currency: ${e.currency}` }, stamp] }];
    case "form16": return [{ category: "OTHER", title: `Form 16 summary - ${who}`, fileName: file("form-16"), expiry: null, lines: [...head, { text: `Annual basic: ${money(e.basicMinor * 12, e.currency)}` }, stamp] }];
    case "experience_relieving": return [{ category: "OTHER", title: `Experience certificate - ${who}`, fileName: file("experience-certificate"), expiry: null, lines: [...head, { text: `Served from ${e.joining}.` }, stamp] }];
    case "transfer": return [{ category: "TRANSFER_ORDER", title: `Transfer order - ${who}`, fileName: file("transfer-order"), expiry: null, lines: [...head, { text: `Posted to ${company}, ${e.location}.` }, stamp] }];
    case "policy_ack": return [{ category: "OTHER", title: `Policy acknowledgement - ${who}`, fileName: file("policy-acknowledgement"), expiry: null, lines: [...head, { text: "Acknowledged the code of conduct and workplace policies." }, stamp] }];
    case "expat_records":
      if (!e.expat) return [];
      return [
        { category: "VISA", title: `Visa summary sheet - ${who}`, fileName: file("visa-summary"), expiry: e.visaExpiry, lines: [...head, { text: "SUMMARY SHEET - NOT A TRAVEL DOCUMENT", bold: true }, { text: `Home country: ${e.homeCountry.toUpperCase()}  Host country: ${e.hostCountry.toUpperCase()}` }, { text: `Visa valid until: ${e.visaExpiry ?? missingText()}` }, stamp] },
        { category: "WORK_PERMIT", title: `Work permit summary sheet - ${who}`, fileName: file("work-permit-summary"), expiry: e.permitExpiry, lines: [...head, { text: "SUMMARY SHEET - NOT A PERMIT", bold: true }, { text: `Permit valid until: ${e.permitExpiry ?? missingText()}` }, stamp] },
      ];
  }
}

/** Files generated PDFs into the employee vault exactly as the documents API does (documents, versions, employee_documents). */
export async function seedDocuments(db: Db, tenant: TenantRow, employees: CreatedEmployee[], kinds: DemoOptions["documents"], batchId: string, report: ReportBuilder): Promise<void> {
  if (!kinds.length || !employees.length) return;
  const uploader = await one<{ id: string }>(db, `select id from memberships where tenant_id = $1 and role in ('owner', 'admin', 'hr_admin') order by created_at limit 1`, [tenant.id]);
  const uploadedBy = uploader?.id ?? batchId;
  const types = new Map<Category, string>();
  const typeId = async (category: Category) => {
    if (types.has(category)) return types.get(category)!;
    const found = await one<{ id: string }>(db, `select id from document_types where tenant_id = $1 and attributes->>'code' = $2 order by created_at limit 1`, [tenant.id, category]);
    const id = found?.id ?? randomUUID();
    if (!found) await exec(db, `insert into document_types (id, tenant_id, attributes) values ($1, $2, $3::jsonb)`, [id, tenant.id, JSON.stringify({ code: category, name: CATEGORY_NAMES[category], ...demoTag(batchId) })]);
    types.set(category, id); return id;
  };
  const roots = new Map<string, string>();
  const rootOf = async (entityId: string) => {
    if (!roots.has(entityId)) {
      const r = await rows<{ id: string }>(db, `with recursive chain(id, parent, depth) as (
          select id, parent_legal_entity_id, 0 from legal_entities where tenant_id = $1 and id = $2
          union all select le.id, le.parent_legal_entity_id, c.depth + 1 from legal_entities le join chain c on le.id = c.parent and le.tenant_id = $1 where c.depth < 50)
        select id from chain order by depth desc limit 1`, [tenant.id, entityId]);
      roots.set(entityId, r[0]?.id ?? entityId);
    }
    return roots.get(entityId)!;
  };
  type Built = { documentId: string; typeId: string; employeeId: string; documentAttrs: string; versionId: string; versionAttrs: string; groupId: string; companyId: string; category: Category;
    fileName: string; size: number; key: string; expiry: string | null };
  const built: Built[] = [];
  const store = demoStore();
  for (const e of employees) {
    const groupId = await rootOf(e.entity.id);
    for (const kind of kinds) for (const doc of specs(kind, e, e.entity.name)) {
      const bytes = renderPdf(doc.title, doc.lines);
      const documentId = randomUUID();
      const versionId = randomUUID();
      const key = `group/${groupId}/company/${e.entity.id}/employees/${e.id}/${randomUUID()}`;
      const classification = doc.category === "VISA" || doc.category === "WORK_PERMIT" ? "immigration" : doc.category === "OTHER" ? "other" : "employment";
      // The bytes go through the same FileStore path as the documents API (bucket when configured, Postgres otherwise).
      const stored = await putVersionFile(store, { tenantId: tenant.id, documentId, versionId }, new Uint8Array(bytes), "application/pdf");
      built.push({ documentId, versionId, typeId: await typeId(doc.category), employeeId: e.id, groupId, companyId: e.entity.id, category: doc.category, fileName: doc.fileName, size: bytes.length, key, expiry: doc.expiry,
        documentAttrs: JSON.stringify({ title: doc.title, classification, expires_at: doc.expiry, verification: "verified", source: "hr", uploaded_by_name: "Demo data", current_version: 1, storage_key: key, ...demoTag(batchId) }),
        versionAttrs: JSON.stringify({ version: 1, title: doc.title, file_name: doc.fileName, mime: "application/pdf", scan: "available", scan_method: "file-signature", storage_key: key, ...stored, expires_at: doc.expiry, ...demoTag(batchId) }) });
      report.documentBytes += bytes.length;
    }
  }
  // One multi-row insert per table per chunk (3 statements per DOCUMENT_CHUNK documents instead of 3 per document).
  for (let at = 0; at < built.length; at += DOCUMENT_CHUNK) {
    const part = built.slice(at, at + DOCUMENT_CHUNK);
    await exec(db, `insert into documents (id, tenant_id, document_type_id, employee_id, attributes)
      select u.id, $1::uuid, u.type_id, u.employee_id, u.attrs from unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::jsonb[]) as u(id, type_id, employee_id, attrs)`,
    [tenant.id, part.map((b) => b.documentId), part.map((b) => b.typeId), part.map((b) => b.employeeId), part.map((b) => b.documentAttrs)]);
    await exec(db, `insert into document_versions (id, tenant_id, document_id, attributes)
      select u.id, $1::uuid, u.document_id, u.attrs from unnest($2::uuid[], $3::uuid[], $4::jsonb[]) as u(id, document_id, attrs)`,
    [tenant.id, part.map((b) => b.versionId), part.map((b) => b.documentId), part.map((b) => b.versionAttrs)]);
    await exec(db, `insert into employee_documents (tenant_id, root_group_id, company_id, employee_id, document_id, document_category, file_name, mime_type, file_size_bytes, storage_key, expiry_date, uploaded_by)
      select $1::uuid, u.root_group_id, u.company_id, u.employee_id, u.document_id, u.category, u.file_name, 'application/pdf', u.size, u.key, u.expiry, $2::uuid
        from unnest($3::uuid[], $4::uuid[], $5::uuid[], $6::uuid[], $7::text[], $8::text[], $9::bigint[], $10::text[], $11::date[]) as u(root_group_id, company_id, employee_id, document_id, category, file_name, size, key, expiry)`,
    [tenant.id, uploadedBy, part.map((b) => b.groupId), part.map((b) => b.companyId), part.map((b) => b.employeeId), part.map((b) => b.documentId), part.map((b) => b.category), part.map((b) => b.fileName),
      part.map((b) => b.size), part.map((b) => b.key), part.map((b) => b.expiry)]);
  }
  if (!built.length) report.warnings.push("No documents generated for the selected kinds.");
}
