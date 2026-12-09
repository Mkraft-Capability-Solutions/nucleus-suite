/**
 * Repairs lifecycle stamps the volume gap filler (scripts/demo/volume/gaps.ts) wrote on access-control tables. It filled
 * `revoked_at` / `valid_to` on a share of `membership_roles` rows with "created_at + 20 days"; tenant-context.ts treats any
 * revoked_at as revoked, so those members (manager, asset-admin, finance-approver, auditor, …) lost every permission, and
 * the rest would lose it on the stamped date. The filler now skips these tables (ACCESS_TABLES); this clears the stamps
 * already written. Only the filler's exact signature (stamp = created_at + 20 days) is cleared, so a real revocation or
 * an intentional end date is never touched. Then every active membership with no effective role grant gets the grant of
 * its own `memberships.role` (the system role of that code in the same company), so each member has at least the
 * self-service of its role. Finally it checks: members still without an effective grant are listed (masked) and the
 * exit code is 1. Idempotent: a second run finds nothing. One audit_events row per company and table.
 *
 *   npx tsx scripts/admin/repair-member-role-grants.ts            dry run (counts only)
 *   npx tsx scripts/admin/repair-member-role-grants.ts --apply    writes
 *
 * Needs MIGRATION_DATABASE_URL (owner role). Prints counts only.
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { ACCESS_TABLES } from "../demo/volume/gaps";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

/** The gap filler's lifecycle stamp: the row's creation time plus this interval (see valueSql in gaps.ts). */
const FILLER_STAMP_INTERVAL = "20 days";
const STAMP_COLUMNS: readonly string[] = ["revoked_at", "valid_to", "expires_at"];
const IDENT = /^[a-z_]+$/;
/**
 * Partial unique keys "one active row per …" (WHERE revoked_at IS NULL): a stamped row whose twin is already active (a later
 * seed run re-granted the role) stays revoked, so un-revoking it never violates the key; the twin keeps the access.
 */
const ACTIVE_KEYS: Readonly<Record<string, readonly string[]>> = { membership_roles: ["tenant_id", "membership_id", "role_id"] };

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required (owner role).");
  const apply = process.argv.includes("--apply");
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("begin");
    for (const table of ACCESS_TABLES) {
      if (!IDENT.test(table)) throw new Error(`Unsafe identifier ${table}.`);
      const columns = (await client.query<{ column_name: string }>(
        "select column_name from information_schema.columns where table_schema = 'public' and table_name = $1", [table])).rows.map((r) => r.column_name);
      if (!columns.includes("created_at") || !columns.includes("tenant_id")) continue;
      for (const column of STAMP_COLUMNS.filter((c) => columns.includes(c))) {
        const key = column === "revoked_at" ? ACTIVE_KEYS[table] : undefined;
        const noActiveTwin = key
          ? `and not exists (select 1 from ${table} a where a.revoked_at is null and a.id <> t.id and ${key.map((k) => `a.${k} = t.${k}`).join(" and ")})`
          : "";
        const fixed = await client.query<{ tenant_id: string; ids: string[] }>(
          `with upd as (
             update ${table} t set ${column} = null
              where t.${column} = t.created_at + interval '${FILLER_STAMP_INTERVAL}' ${noActiveTwin} returning t.tenant_id, t.id)
           select tenant_id::text, array_agg(id::text order by id) ids from upd group by 1`,
        );
        for (const row of fixed.rows) {
          await client.query(
            `insert into audit_events (tenant_id, action, entity_type, entity_id, reason, correlation_id, before, after)
             values ($1::uuid, 'demo.filler.access_stamps_repaired', $2, $1::uuid, $3, gen_random_uuid(), $4::jsonb, $5::jsonb)`,
            [row.tenant_id, table, `Data repair: seed filler set ${column} on access rows, withdrawing the member's role`,
              JSON.stringify({ column, value: `created_at + ${FILLER_STAMP_INTERVAL}`, ids: row.ids }), JSON.stringify({ column, value: null })],
          );
        }
        const total = fixed.rows.reduce((sum, row) => sum + row.ids.length, 0);
        console.info(`${table}.${column}: ${total} cleared`);
      }
    }
    // Same "effective grant" rule as src/server/identity/tenant-context.ts.
    const effective = `mr.membership_id = m.id and mr.tenant_id = m.tenant_id and mr.revoked_at is null and mr.valid_from <= now()
      and (mr.valid_to is null or mr.valid_to > now())`;
    const granted = await client.query<{ tenant_id: string; ids: string[] }>(
      `with ins as (
         insert into membership_roles (tenant_id, membership_id, role_id)
         select m.tenant_id, m.id, r.id from memberships m
           join roles r on r.tenant_id = m.tenant_id and r.code = m.role and r.status = 'active'
          where m.status = 'active'
            and not exists (select 1 from membership_roles mr join roles x on x.id = mr.role_id and x.status = 'active' where ${effective})
         on conflict do nothing returning tenant_id, membership_id)
       select tenant_id::text, array_agg(membership_id::text order by membership_id) ids from ins group by 1`,
    );
    for (const row of granted.rows) {
      await client.query(
        `insert into audit_events (tenant_id, action, entity_type, entity_id, reason, correlation_id, before, after)
         values ($1::uuid, 'demo.membership.role_granted', 'membership_roles', $1::uuid, $2, gen_random_uuid(), $3::jsonb, $4::jsonb)`,
        [row.tenant_id, "Data repair: active member had no effective role grant; granted the role of memberships.role",
          JSON.stringify({ memberships: row.ids, grants: 0 }), JSON.stringify({ memberships: row.ids, grants: 1 })],
      );
    }
    console.info(`membership_roles: ${granted.rows.reduce((sum, row) => sum + row.ids.length, 0)} missing grant(s) added`);
    const ungranted = (await client.query<{ who: string; role: string }>(
      `select left(u.email, 2) || '…@' || split_part(u.email, '@', 2) who, m.role from memberships m join "user" u on u.id = m.user_id
        where m.status = 'active'
          and not exists (select 1 from membership_roles mr join roles x on x.id = mr.role_id and x.status = 'active' where ${effective})
        order by 1`)).rows;
    ungranted.forEach((row) => console.info(`check: no effective role grant for ${row.who} (memberships.role = ${row.role}; no active role of that code)`));
    if (ungranted.length) process.exitCode = 1;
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
