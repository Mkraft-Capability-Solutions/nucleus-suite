/**
 * Moves legacy base64 document files from Postgres into the object-storage bucket.
 *
 *   npx tsx scripts/storage/migrate-documents-to-bucket.ts                      # dry run, all tenants
 *   npx tsx scripts/storage/migrate-documents-to-bucket.ts --apply              # copy, verify SHA-256, then clear content_base64
 *   npx tsx scripts/storage/migrate-documents-to-bucket.ts --apply --tenant <uuid> --batch 25 --delay-ms 200
 *
 * Needs MIGRATION_DATABASE_URL and the STORAGE_S3_* variables. Prints counts only. Re-runnable.
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { s3Config } from "../../src/server/storage/config";
import { migrateTenant, type LegacyFile } from "../../src/server/storage/migrate-core";
import { S3FileStore } from "../../src/server/storage/s3-store";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const flag = (name: string) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : undefined; };

async function main() {
  const apply = process.argv.includes("--apply");
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const s3 = s3Config();
  if (apply && !s3) throw new Error("Set the STORAGE_S3_* variables before --apply.");
  const store = new S3FileStore(s3 ?? { endpoint: "", region: "", bucket: "", accessKeyId: "", secretAccessKey: "" });
  const pool = new Pool({ connectionString: url, max: 2 });
  try {
    const only = flag("--tenant");
    const tenants = only ? [only] : (await pool.query<{ tenant_id: string }>(`select distinct tenant_id from document_versions where attributes ? 'content_base64' order by 1`)).rows.map((r) => r.tenant_id);
    const total = { scanned: 0, copied: 0, verified: 0, cleared: 0, failed: 0 };
    for (const tenantId of tenants) {
      const counts = await migrateTenant({
        store, tenantId, apply, batchSize: Number(flag("--batch") ?? 25), delayMs: Number(flag("--delay-ms") ?? 200),
        ports: {
          async candidates(tid, after, limit) {
            const res = await pool.query(
              `select v.id as version_id, v.document_id, v.attributes->>'content_base64' as content, coalesce(v.attributes->>'mime', 'application/octet-stream') as mime, v.attributes->>'sha256' as sha256
               from document_versions v where v.tenant_id = $1 and v.attributes ? 'content_base64' and ($2::uuid is null or v.id > $2::uuid) order by v.id limit $3`, [tid, after, limit]);
            return res.rows.map((r): LegacyFile => ({ tenantId: tid, documentId: r.document_id, versionId: r.version_id, contentBase64: r.content, mime: r.mime, sha256: r.sha256 }));
          },
          async markMigrated(file, update) {
            const client = await pool.connect();
            try {
              await client.query("begin");
              await client.query(`select set_config('app.tenant_id', $1, true)`, [file.tenantId]);
              await client.query(
                `update document_versions set attributes = (attributes - 'content_base64') || $3::jsonb, updated_at = now() where tenant_id = $1 and id = $2`,
                [file.tenantId, file.versionId, JSON.stringify({ storage_backend: "bucket", object_key: update.objectKey, sha256: update.sha256, size_bytes: update.sizeBytes })]);
              await client.query("commit");
            } catch (error) { await client.query("rollback"); throw error; } finally { client.release(); }
          },
        },
      });
      for (const k of Object.keys(total) as Array<keyof typeof total>) total[k] += counts[k];
    }
    console.log(JSON.stringify({ mode: apply ? "apply" : "dry-run", tenants: tenants.length, ...total }));
  } finally { await pool.end(); }
}

main().catch((error: Error) => { console.error(error.message); process.exit(1); });
