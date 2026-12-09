/**
 * Removes payslip documents that no payslip links to (left by an old double seed), through the documents service so
 * the bucket objects go too. Re-checks before every delete that nothing references the document.
 * Runs as the tenant's owner membership. Dry run by default.
 *   NODE_OPTIONS=--conditions=react-server npx tsx scripts/admin/remove-orphan-payslip-documents.ts [--apply] [slug]
 */
import { randomUUID } from "node:crypto";
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

async function main() {
  const { deleteFromLibrary } = await import("../../src/server/documents/library");
  const apply = process.argv.includes("--apply");
  const slug = process.argv.slice(2).find((arg) => !arg.startsWith("--")) ?? "nucleus-suite";
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL || process.env.DATABASE_URL, max: 1 });
  try {
    const tenant = (await pool.query("select id::text from tenants where slug = $1", [slug])).rows[0] as { id: string } | undefined;
    if (!tenant) throw new Error(`Unknown company ${slug}`);
    const owner = (await pool.query(
      `select m.id::text as membership_id, m.user_id::text as user_id, m.employee_id::text as employee_id, array_agg(distinct r.code) as roles
       from memberships m join membership_roles mr on mr.membership_id = m.id and mr.revoked_at is null join roles r on r.id = mr.role_id
       where m.tenant_id = $1::uuid and lower(replace(r.code, '-', '_')) in ('owner', 'super_admin', 'org_owner', 'tenant_owner') group by m.id, m.user_id, m.employee_id limit 1`, [tenant.id])).rows[0] as { membership_id: string; user_id: string; employee_id: string | null; roles: string[] } | undefined;
    if (!owner) throw new Error("No owner or super_admin membership found for this company");
    const permissions = (await pool.query("select permission_key from permissions where status = 'active'")).rows.map((row: { permission_key: string }) => row.permission_key);
    const access = { tenantId: tenant.id, context: { actorUserId: owner.user_id, membershipId: owner.membership_id, tenantId: tenant.id, employeeId: owner.employee_id, roles: owner.roles, permissions } };

    const fks = (await pool.query(`select distinct tc.table_name t, kcu.column_name c from information_schema.table_constraints tc join information_schema.key_column_usage kcu on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
      join information_schema.constraint_column_usage ccu on ccu.constraint_name = tc.constraint_name where tc.constraint_type = 'FOREIGN KEY' and ccu.table_name = 'documents' and ccu.column_name = 'id' and tc.table_name <> 'document_versions'`)).rows as Array<{ t: string; c: string }>;
    const referenced = `select ${fks.map((f) => `${f.c}::text as id from ${f.t} where ${f.c} is not null`).join(" union select ")}`;
    const orphans = (await pool.query(
      `with refd as (${referenced}) select d.id::text id from documents d join document_types dt on dt.id = d.document_type_id and dt.attributes->>'code' = 'PAYSLIP'
       where d.tenant_id = $1::uuid and d.record_status <> 'deleted' and not exists (select 1 from payslips p where p.document_id = d.id) and not exists (select 1 from refd where refd.id = d.id::text) order by d.id`, [tenant.id])).rows as Array<{ id: string }>;
    console.log(`${slug}: ${orphans.length} unreferenced payslip documents (${fks.length} referencing tables checked)`);
    if (!apply) return;
    let deleted = 0;
    for (const { id } of orphans) {
      await deleteFromLibrary(access as never, id, "Orphan duplicate of a payslip document from an earlier double seed", randomUUID());
      deleted += 1;
    }
    console.log(`${slug}: deleted ${deleted}`);
  } finally { await pool.end(); }
}
main().catch((error) => { console.error((error as Error).message); process.exit(1); });
