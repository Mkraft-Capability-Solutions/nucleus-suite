/**
 * Repairs payslip labelling against the payroll run that produced the figures:
 *  1. A payslip whose attributes.period differs from its run's period gets the run's period, and its linked payslip
 *     document gets the matching code and title (PAYSLIP-<period>-<employee prefix>, "Payslip <period>").
 *  2. Demo placeholder payslips with no period and no totals (attributes.demo = true) are removed with their
 *     placeholder document, when nothing else references that document.
 * Dry run by default (everything rolled back); --apply commits. One audit event per company.
 *
 *   npx tsx scripts/admin/fix-payslip-periods.ts [--apply] [--tenant <slug>]
 */
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const apply = argv.includes("--apply");
const at = argv.indexOf("--tenant");
const only = at >= 0 ? argv[at + 1] : null;

async function step<T>(client: PoolClient, name: string, run: () => Promise<T>): Promise<T | null> {
  await client.query(`savepoint ${name}`);
  try {
    const result = await run();
    await client.query(`release savepoint ${name}`);
    return result;
  } catch (error) {
    await client.query(`rollback to savepoint ${name}`);
    console.warn(`  ${name} skipped: ${error instanceof Error ? error.message : "failed"}`);
    return null;
  }
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1 });
  pool.on("error", () => undefined);
  const client = await pool.connect();
  try {
    await client.query("begin");
    const tenants = await client.query<{ id: string; slug: string }>("select id::text, slug from tenants where ($1::text is null or slug = $1) order by slug", [only]);
    for (const tenant of tenants.rows) {
      const relabel = await step(client, "relabel", async () => {
        const slips = await client.query<{ id: string; document_id: string | null; employee_id: string; period: string }>(`
          update payslips p set attributes = jsonb_set(p.attributes, '{period}', to_jsonb(r.period)), updated_at = now()
            from payroll_run_employees e join payroll_runs r on r.id = e.payroll_run_id and r.tenant_id = e.tenant_id
           where p.tenant_id = $1 and e.id = p.payroll_run_employee_id and e.tenant_id = p.tenant_id
             and p.attributes->>'period' is not null and p.attributes->>'period' is distinct from r.period
          returning p.id, p.document_id::text, e.employee_id::text, r.period`, [tenant.id]);
        // Two phases: the periods shift as a chain, so a final code can still belong to a row not yet relabelled.
        const linked = slips.rows.filter((slip) => slip.document_id);
        const ids = linked.map((slip) => slip.document_id);
        await client.query(`update documents set attributes = attributes || jsonb_build_object('code', (attributes->>'code') || '~' || id::text)
           where tenant_id = $1 and id = any($2::uuid[]) and attributes->>'classification' = 'payslip'`, [tenant.id, ids]);
        const result = await client.query(`
          update documents d set attributes = d.attributes || jsonb_build_object('code', 'PAYSLIP-' || u.period || '-' || left(u.employee_id, 8), 'title', 'Payslip ' || u.period), updated_at = now()
            from unnest($2::uuid[], $3::text[], $4::text[]) as u(id, period, employee_id)
           where d.tenant_id = $1 and d.id = u.id and d.attributes->>'classification' = 'payslip'`,
          [tenant.id, ids, linked.map((slip) => slip.period), linked.map((slip) => slip.employee_id)]);
        const documents = result.rowCount ?? 0;
        return { payslips: slips.rowCount ?? 0, documents };
      });
      const removed = await step(client, "placeholders", async () => {
        const gone = await client.query<{ document_id: string | null }>(`
          delete from payslips where tenant_id = $1 and (attributes->>'demo')::boolean is true
             and attributes->>'period' is null and attributes->'totals'->>'net_minor' is null
          returning document_id::text`, [tenant.id]);
        let documents = 0;
        for (const row of gone.rows) {
          if (!row.document_id) continue;
          const kept = await step(client, "document", async () => {
            // Every child of the placeholder's versions (expiries, extractions, …), found from the catalog, not a fixed list.
            const children = await client.query<{ tbl: string; col: string }>(`select c.conrelid::regclass::text as tbl, a.attname as col
                from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey) and a.attname <> 'tenant_id'
               where c.contype = 'f' and c.confrelid = 'document_versions'::regclass`);
        for (const child of children.rows) {
              await client.query(`delete from ${child.tbl} where "${child.col}" in (select id from document_versions where tenant_id = $1 and document_id = $2::uuid)`, [tenant.id, row.document_id]);
            }
            await client.query("delete from document_versions where tenant_id = $1 and document_id = $2::uuid", [tenant.id, row.document_id]);
            const d = await client.query(`delete from documents where tenant_id = $1 and id = $2::uuid and attributes->>'classification' = 'payslip'
                and not exists (select 1 from payslips p where p.document_id = documents.id)`, [tenant.id, row.document_id]);
            return d.rowCount ?? 0;
          });
          documents += kept ?? 0;
        }
        return { payslips: gone.rowCount ?? 0, documents };
      });
      console.info(`${tenant.slug.padEnd(22)} relabelled ${relabel?.payslips ?? 0} payslips / ${relabel?.documents ?? 0} documents; removed ${removed?.payslips ?? 0} placeholders / ${removed?.documents ?? 0} documents`);
      if ((relabel?.payslips ?? 0) + (removed?.payslips ?? 0) > 0) {
        await client.query(`insert into audit_events (tenant_id, action, entity_type, entity_id, reason, after)
          values ($1::uuid, 'payroll.payslip.repair', 'payslip', $1::uuid, 'Payslip period aligned with its payroll run; empty demo placeholders removed', $2::jsonb)`,
          [tenant.id, JSON.stringify({ relabel, removed })]);
      }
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
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The repair failed.");
  process.exitCode = 1;
});
