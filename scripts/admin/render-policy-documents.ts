/**
 * Policy documents whose version has no file: renders each policy's controlled copy on its company letterhead,
 * stores it in the bucket through the FileStore and links it (a policy document + version, then the knowledge
 * document is pointed at them). Idempotent: a knowledge document already linked to a policy document is skipped.
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/admin/render-policy-documents.ts [--apply] [slug ...]
 */
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { Pool } from "pg";
import { renderPolicyPdf } from "../../src/lib/documents/policy-layout";
import { buildCompanyIdentity } from "../../src/server/documents/company-identity";
import { pdfImageFrom } from "../../src/server/documents/logo-image";
import { letterDate } from "../../src/server/letters/render";
import { s3Config } from "../../src/server/storage/config";
import { putVersionFile } from "../../src/server/storage/files";
import { S3FileStore } from "../../src/server/storage/s3-store";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
type Row = Record<string, string | null>;

async function main() {
  const apply = process.argv.includes("--apply");
  const slugs = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL, max: 1 });
  const cfg = s3Config();
  if (apply && !cfg) throw new Error("The bucket is not configured; refusing to store policy files inline.");
  const store = cfg ? new S3FileStore(cfg) : null;
  const today = new Date().toISOString().slice(0, 10);
  try {
    const tenants = (await pool.query("select t.id::text, t.slug, coalesce(nullif(t.legal_name, ''), t.name) as name, coalesce(s.settings, '{}'::jsonb) as settings from tenants t left join tenant_settings s on s.tenant_id = t.id where t.slug = any($1::text[]) order by t.slug", [slugs.length ? slugs : ["vindhya-precision", "vindhya-components"]])).rows as Array<{ id: string; slug: string; name: string; settings: Record<string, unknown> }>;
    for (const tenant of tenants) {
      const entity = (await pool.query("select legal_name, attributes from legal_entities where tenant_id = $1::uuid and status = 'active' order by created_at limit 1", [tenant.id])).rows[0] ?? null;
      const hr = (await pool.query("select trim(coalesce(first_name, '') || ' ' || coalesce(last_name, '')) as name, designation from employees where tenant_id = $1::uuid and status = 'active' and designation ~* '(head.*(hr|human)|(hr|human).*(head|director|manager))' order by employee_code limit 1", [tenant.id])).rows[0] ?? null;
      const key = (tenant.settings.branding as Record<string, string> | undefined)?.logoObjectKeyLight;
      let logo = null;
      if (key && store) { const stream = await store.get(key); if (stream) logo = await pdfImageFrom(new Uint8Array(await new Response(stream).arrayBuffer())); }
      const identity = buildCompanyIdentity({ tenantName: tenant.name, settings: tenant.settings, entity, signatory: hr, logo });
      const type = (await pool.query("select id::text from document_types where tenant_id = $1::uuid and attributes->>'code' = 'POLICY'", [tenant.id])).rows[0] as { id: string } | undefined;
      const rows = (await pool.query(
        `select k.id::text, k.attributes, ks.attributes->>'name' as source_name, d.attributes->>'policy_for' as linked
         from knowledge_documents k join knowledge_sources ks on ks.id = k.knowledge_source_id join documents d on d.id = k.document_id
         where k.tenant_id = $1::uuid order by k.attributes->>'code'`, [tenant.id])).rows as Array<{ id: string; attributes: Row; source_name: string; linked: string | null }>;
      const todo = rows.filter((row) => !row.linked);
      console.log(`${tenant.slug}: ${todo.length} policy documents to render (${rows.length - todo.length} already done)`);
      if (!apply) continue;
      const typeId = type?.id ?? (await pool.query("insert into document_types (tenant_id, attributes) values ($1::uuid, $2::jsonb) returning id::text", [tenant.id, JSON.stringify({ code: "POLICY", name: "Company policy", title: "Company policy", source: "master_data", status: "active" })])).rows[0].id as string;
      for (const row of todo) {
        const documentId = randomUUID();
        const versionId = randomUUID();
        const title = row.source_name;
        const bytes = renderPolicyPdf({ identity, title, reference: row.attributes.code, version: "1.0", effectiveFrom: letterDate(row.attributes.effectiveFrom) ?? null, owner: hr?.name ? `${hr.name}, ${hr.designation}` : null, generatedOn: letterDate(today) ?? today });
        const stored = await putVersionFile(store, { tenantId: tenant.id, documentId, versionId }, bytes, "application/pdf");
        const fileName = `${title.replace(/[^\w.-]+/g, "-")}-${row.attributes.code}.pdf`;
        await pool.query("begin");
        try {
          await pool.query("insert into documents (id, tenant_id, document_type_id, employee_id, attributes) values ($1::uuid, $2::uuid, $3::uuid, null, $4::jsonb)", [documentId, tenant.id, typeId, JSON.stringify({ title, code: row.attributes.code, classification: "policy", policy_for: row.id, verification: "verified", source: "system", current_version: 1, issued_on: row.attributes.effectiveFrom ?? null })]);
          await pool.query("insert into document_versions (id, tenant_id, document_id, attributes) values ($1::uuid, $2::uuid, $3::uuid, $4::jsonb)", [versionId, tenant.id, documentId, JSON.stringify({ version: 1, title, file_name: fileName, mime: "application/pdf", scan: "available", scan_method: "generated", ...stored })]);
          await pool.query("update knowledge_documents set document_id = $2::uuid, document_version_id = $3::uuid, updated_at = now() where id = $1::uuid", [row.id, documentId, versionId]);
          await pool.query("commit");
        } catch (error) { await pool.query("rollback"); if (store && stored.object_key) await store.delete(stored.object_key); throw error; }
      }
      console.log(`${tenant.slug}: rendered ${todo.length}`);
    }
  } finally { await pool.end(); }
}
main().catch((error) => { console.error((error as Error).message); process.exit(1); });
