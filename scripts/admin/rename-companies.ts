/**
 * Renames the four demo companies to four independent companies in four sectors. Each stays its own tenant: only that
 * tenant's own rows change (tenant name / legal name, its legal entities' names and industry). Slugs (internal ids used
 * by scripts) do not change. Dry run by default; --apply commits. One audit event per company.
 *
 *   npx tsx scripts/admin/rename-companies.ts [--apply]
 */
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const apply = process.argv.includes("--apply");

/** slug → new identity. The single source for the names (build-master-sheet reads the same table). */
export const COMPANY_IDENTITIES: Readonly<Record<string, { name: string; industry: string; vertical: string }>> = {
  "nucleus-suite": { name: "Nucleus Infotech Solutions Pvt. Ltd.", industry: "IT services and software products", vertical: "TECHNOLOGY" },
  "vindhya-precision": { name: "Vindhya Precision Engineering Pvt. Ltd.", industry: "Manufacturing (precision engineering)", vertical: "MANUFACTURING" },
  "nucleus-hrms": { name: "Sahyadri Finserv Pvt. Ltd.", industry: "Banking and financial services (BFSI)", vertical: "FINANCIAL_SERVICES" },
  "vindhya-components": { name: "Kaveri Logistics & Warehousing Pvt. Ltd.", industry: "Logistics and warehousing", vertical: "LOGISTICS" },
};

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1 });
  pool.on("error", () => undefined);
  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const [slug, identity] of Object.entries(COMPANY_IDENTITIES)) {
      const tenant = (await client.query<{ id: string; name: string }>("select id::text, name from tenants where slug = $1", [slug])).rows[0];
      if (!tenant) { console.warn(`${slug}: not found, skipped`); continue; }
      await client.query("update tenants set name = $2, legal_name = $2, updated_at = now() where id = $1::uuid", [tenant.id, identity.name]);
      // Only this tenant's legal entities; the root entity takes the company name.
      const entities = await client.query(`update legal_entities set legal_name = case when parent_legal_entity_id is null then $2 else legal_name end,
          industry = $3, industry_vertical = $4, attributes = attributes || jsonb_build_object('name', case when parent_legal_entity_id is null then $2 else coalesce(attributes->>'name', legal_name) end),
          updated_at = now() where tenant_id = $1::uuid`, [tenant.id, identity.name, identity.industry, identity.vertical]);
      await client.query(`insert into audit_events (tenant_id, action, entity_type, entity_id, reason, before, after)
          values ($1::uuid, 'tenant.renamed', 'tenant', $1::uuid, 'Company renamed to its sector identity', $2::jsonb, $3::jsonb)`,
        [tenant.id, JSON.stringify({ name: tenant.name }), JSON.stringify(identity)]);
      console.info(`${slug.padEnd(20)} ${tenant.name}  →  ${identity.name}  (${identity.vertical}; ${entities.rowCount ?? 0} legal entities)`);
    }
    await client.query(apply ? "commit" : "rollback");
    console.info(apply ? "Committed." : "Dry run: rolled back. Re-run with --apply to write.");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The rename failed.");
  process.exitCode = 1;
});
