/**
 * Repairs gap-filler rows whose two references to the same table point at one record (a self-nominated recognition, a
 * manager coaching themselves, a debit account equal to the credit account, an attendance session whose IN and OUT are the
 * same punch, …). scripts/demo/seed-fill-gaps.ts gave every such column the same parent row; it now offsets them. This applies
 * the same rule to the rows already written: the second reference is moved to the next record of the same company, so the
 * row is kept (nothing is deleted). Only filler rows (attributes.demo = true) are touched; each table gets an audit_events row
 * per company. goal_links are handled by archive-self-goal-links.ts.
 *
 *   npx tsx scripts/admin/repair-filler-self-links.ts            dry run (counts only)
 *   npx tsx scripts/admin/repair-filler-self-links.ts --apply    writes
 *
 * Needs MIGRATION_DATABASE_URL (owner role). Prints counts only.
 */
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

/** table, the column that keeps its value, the column that is moved, and the table both reference. */
/**
 * `sameEmployee`: the replacement must belong to the same employee as the kept record (punches, salary assignments).
 * `manager`: the replacement is the subject's own manager (employees.manager_employee_id), never an arbitrary person.
 */
type Pair = { table: string; keep: string; move: string; ref: string; sameEmployee?: boolean; manager?: boolean };

const PAIRS: ReadonlyArray<Pair> = [
  { table: "recognition_events", keep: "recipient_employee_id", move: "nominator_employee_id", ref: "employees" },
  { table: "position_relationships", keep: "from_position_id", move: "to_position_id", ref: "positions" },
  { table: "manager_coaching_notes", keep: "subject_employee_id", move: "manager_employee_id", ref: "employees", manager: true },
  { table: "gl_mappings", keep: "debit_account_id", move: "credit_account_id", ref: "gl_accounts" },
  { table: "feedback_requests", keep: "subject_employee_id", move: "requester_employee_id", ref: "employees" },
  { table: "feedback_entries", keep: "subject_employee_id", move: "author_employee_id", ref: "employees" },
  { table: "exchange_rate_snapshots", keep: "base_currency_id", move: "quote_currency_id", ref: "currencies" },
  { table: "compensation_proposals", keep: "current_salary_assignment_id", move: "proposed_salary_assignment_id", ref: "employee_salary_assignments", sameEmployee: true },
  { table: "attendance_sessions", keep: "in_event_id", move: "out_event_id", ref: "attendance_events", sameEmployee: true },
  { table: "attendance_breaks", keep: "in_event_id", move: "out_event_id", ref: "attendance_events", sameEmployee: true },
];

const IDENT = /^[a-z_]+$/;

/** Whether the referenced table is tenant-scoped (global reference tables such as currencies are not). */
async function tenantScoped(client: PoolClient, table: string): Promise<boolean> {
  const r = await client.query("select 1 from information_schema.columns where table_schema = 'public' and table_name = $1 and column_name = 'tenant_id'", [table]);
  return (r.rowCount ?? 0) > 0;
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required (owner role).");
  const apply = process.argv.includes("--apply");
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const pair of PAIRS) {
      if (![pair.table, pair.keep, pair.move, pair.ref].every((name) => IDENT.test(name))) throw new Error(`Unsafe identifier in ${pair.table}.`);
      const scoped = await tenantScoped(client, pair.ref);
      const owner = pair.sameEmployee ? "r.employee_id = (select k.employee_id from " + pair.ref + " k where k.id = b.keep_id) and " : "";
      const scope = (scoped ? "r.tenant_id = b.tenant_id and " : "") + owner;
      const choice = pair.manager
        ? "(select e.manager_employee_id from employees e where e.id = b.keep_id and e.manager_employee_id <> b.keep_id)"
        : `coalesce(
             (select r.id from ${pair.ref} r where ${scope}r.id > b.keep_id order by r.id limit 1),
             (select r.id from ${pair.ref} r where ${scope}r.id <> b.keep_id order by r.id limit 1))`;
      // Each self-linked row gets the next record (by id, wrapping round) of the referenced table that differs from `keep`.
      const moved = await client.query<{ tenant_id: string; ids: string[] }>(
        `with bad as (
           select t.id, t.tenant_id, t.${pair.keep} as keep_id from ${pair.table} t
            where t.${pair.keep} = t.${pair.move} and t.attributes->>'demo' = 'true'),
         pick as (
           select b.id, b.tenant_id, ${choice} as other_id from bad b),
         upd as (
           update ${pair.table} t set ${pair.move} = p.other_id, updated_at = now(), version = t.version + 1
             from pick p where t.id = p.id and p.other_id is not null returning t.tenant_id, t.id)
         select tenant_id::text, array_agg(id::text order by id) ids from upd group by 1`,
      );
      for (const row of moved.rows) {
        await client.query(
          `insert into audit_events (tenant_id, action, entity_type, entity_id, reason, correlation_id, before, after)
           values ($1::uuid, 'demo.filler.self_links_repaired', $2, $1::uuid, $3, gen_random_uuid(), $4::jsonb, $5::jsonb)`,
          [row.tenant_id, pair.table, `Data repair: filler rows referenced the same ${pair.ref} record twice`,
            JSON.stringify({ column: pair.move, equalTo: pair.keep, ids: row.ids }), JSON.stringify({ column: pair.move, movedTo: "next distinct record" })],
        );
      }
      const total = moved.rows.reduce((sum, row) => sum + row.ids.length, 0);
      const left = Number((await client.query<{ n: string }>(`select count(*) n from ${pair.table} where ${pair.keep} = ${pair.move} and attributes->>'demo' = 'true'`)).rows[0]?.n ?? 0);
      console.info(`${pair.table}: ${total} repaired${left ? `, ${left} left (no fitting ${pair.ref} record)` : ""}`);
    }
    if (apply) { await client.query("commit"); console.info("Applied."); }
    else { await client.query("rollback"); console.info("Dry run: rolled back. Re-run with --apply."); }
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
