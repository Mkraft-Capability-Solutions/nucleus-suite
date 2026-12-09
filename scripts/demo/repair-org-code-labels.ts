/**
 * Repairs stored display text that seeders built from organisation codes instead of names, so no screen shows
 * a raw department / location code (owner rule: OU-/DEP-/LOC-/DES- codes are resolved to names).
 *
 *   npx tsx scripts/demo/repair-org-code-labels.ts            # dry run: counts only, everything rolled back
 *   npx tsx scripts/demo/repair-org-code-labels.ts --apply    # commit
 *
 * What it rewrites (per tenant, names from that tenant's own masters):
 *  1. Records created by scripts/demo/seed-fill-gaps.ts (`attributes.demo = true`): `attributes.department`
 *     held the employee's department code and `attributes.description` ended "(<employee code>, <department code>)".
 *     Both now carry the department master's name.
 *  2. `manpower_plan_lines.attributes.name/title` built as "<org unit> <designation> <location>" codes by
 *     scripts/seed/load-master.ts: rebuilt as "<department> · <designation title> · <location>" names.
 *  3. `holiday_calendars.attributes.name/title` "<location code> holidays": the location's name instead.
 * Idempotent: a value that no longer matches the code form is left alone, so a re-run changes nothing.
 * Codes themselves (typed FK columns, `attributes.code`, `employees.department/location`) are not touched.
 * Reads MIGRATION_DATABASE_URL from the environment only; prints counts, never row contents.
 */
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const APPLY = process.argv.includes("--apply");

type Count = { table: string; updated: number };

/** Tenant tables with a jsonb `attributes` column, from the catalogue (identifiers are quoted below). */
async function attributeTables(client: PoolClient): Promise<string[]> {
  const { rows } = await client.query<{ table_name: string }>(
    `select c.table_name from information_schema.columns c
       join information_schema.columns t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.column_name = 'tenant_id'
      where c.table_schema = 'public' and c.column_name = 'attributes' and c.data_type = 'jsonb'
        and c.table_name not in ('departments', 'locations')
      order by 1`,
  );
  return rows.map((row) => row.table_name);
}

const quoted = (identifier: string) => `"${identifier.replace(/"/g, '""')}"`;

async function repairSeededDepartments(client: PoolClient, table: string): Promise<number> {
  const t = quoted(table);
  await client.query("savepoint repair_table");
  try {
    const result = await client.query(
      `update ${t} r
          set attributes = r.attributes
                || jsonb_build_object('department', d.name)
                || case when r.attributes->>'description' like '%, ' || d.code || ')'
                        then jsonb_build_object('description', left(r.attributes->>'description', length(r.attributes->>'description') - length(d.code) - 1) || d.name || ')')
                        else '{}'::jsonb end
         from (select tenant_id, attributes->>'code' as code, attributes->>'name' as name from departments
                where coalesce(trim(attributes->>'name'), '') <> '' and coalesce(attributes->>'code', '') <> '') d
        where d.tenant_id = r.tenant_id and r.attributes->>'demo' = 'true' and r.attributes->>'department' = d.code`,
    );
    await client.query("release savepoint repair_table");
    return result.rowCount ?? 0;
  } catch (error) {
    // A table whose row shape does not allow the update (e.g. a check on attributes) is reported, not fatal.
    await client.query("rollback to savepoint repair_table");
    console.warn(`  skipped ${table}: ${(error as { code?: string }).code ?? "error"}`);
    return 0;
  }
}

async function repairPlanLines(client: PoolClient): Promise<number> {
  const result = await client.query(
    `update manpower_plan_lines l
        set attributes = l.attributes || jsonb_build_object('name', x.label, 'title', x.label)
       from (
         select l2.id, concat_ws(' · ', coalesce(nullif(trim(d.attributes->>'name'), ''), d.attributes->>'code'),
                                        coalesce(nullif(trim(j.attributes->>'name'), ''), l2.attributes->>'designation'),
                                        coalesce(nullif(trim(loc.attributes->>'name'), ''), loc.attributes->>'code')) as label,
                concat_ws(' ', d.attributes->>'code', l2.attributes->>'designation', loc.attributes->>'code') as coded
           from manpower_plan_lines l2
           join departments d on d.tenant_id = l2.tenant_id and d.id = l2.department_id
           join locations loc on loc.tenant_id = l2.tenant_id and loc.id = l2.location_id
           left join job_profiles j on j.tenant_id = l2.tenant_id and j.attributes->>'code' = l2.attributes->>'designation'
       ) x
      where x.id = l.id and l.attributes->>'name' = x.coded`,
  );
  return result.rowCount ?? 0;
}

async function repairHolidayCalendars(client: PoolClient): Promise<number> {
  const result = await client.query(
    `update holiday_calendars h
        set attributes = h.attributes || jsonb_build_object('name', loc.attributes->>'name' || ' holidays', 'title', loc.attributes->>'name' || ' holidays')
       from locations loc
      where loc.tenant_id = h.tenant_id and coalesce(trim(loc.attributes->>'name'), '') <> ''
        and h.attributes->>'location' = loc.attributes->>'code'
        and h.attributes->>'name' = (loc.attributes->>'code') || ' holidays'`,
  );
  return result.rowCount ?? 0;
}

async function main() {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  const counts: Count[] = [];
  try {
    await client.query("begin");
    await client.query("set local lock_timeout = '10s'");
    for (const table of await attributeTables(client)) {
      const updated = await repairSeededDepartments(client, table);
      if (updated) counts.push({ table, updated });
    }
    counts.push({ table: "manpower_plan_lines (names)", updated: await repairPlanLines(client) });
    counts.push({ table: "holiday_calendars (names)", updated: await repairHolidayCalendars(client) });
    await client.query(APPLY ? "commit" : "rollback");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
  for (const count of counts) console.info(`${count.table}: ${count.updated}`);
  console.info(APPLY ? "Committed." : "Dry run — rolled back. Pass --apply to commit.");
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
