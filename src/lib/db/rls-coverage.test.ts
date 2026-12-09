import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RUNTIME_GROUP_ROLE } from "./runtime-role";

/**
 * RLS coverage (rule NEW_TENANCY-RLS): every public table with a tenant_id has ENABLE + FORCE row-level security, at
 * least one policy, USING and WITH CHECK on every ALL/UPDATE policy, and an index leading with tenant_id; and
 * `app_runtime` cannot read or write another tenant's rows.
 *
 * Opt-in: set TEST_LOCAL_PG_URL to a throwaway LOCAL database (migrated with db/migrations) whose role may
 * `SET ROLE app_runtime`. Non-local hosts are refused so this never runs against a shared database.
 * Everything the cross-tenant test writes is rolled back.
 */
const URL_VALUE = process.env.TEST_LOCAL_PG_URL?.trim() ?? "";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

function isLocal(connectionString: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(connectionString).hostname);
  } catch {
    return false;
  }
}

const ENABLED = URL_VALUE !== "" && isLocal(URL_VALUE);

/** Tables that hold a tenant_id but are global/control-plane by design. Keep empty unless an ADR says otherwise. */
const TENANT_COLUMN_ALLOW_LIST: readonly string[] = [];

type TableRow = { table_name: string; enabled: boolean; forced: boolean; policies: number; leading_index: boolean };
type PolicyRow = { table_name: string; policy_name: string; command: string; has_using: boolean; has_check: boolean };

describe.skipIf(!ENABLED)("row-level security coverage (TEST_LOCAL_PG_URL)", { timeout: 120_000 }, () => {
  const client = new Client({ connectionString: URL_VALUE });

  beforeAll(async () => {
    await client.connect();
  });
  afterAll(async () => {
    await client.end();
  });

  async function tenantTables(): Promise<TableRow[]> {
    const { rows } = await client.query<TableRow>(`
      select c.relname as table_name, c.relrowsecurity as enabled, c.relforcerowsecurity as forced,
             (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
             exists (select 1 from pg_index i where i.indrelid = c.oid and i.indkey[0] = a.attnum) as leading_index
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relispartition
      order by 1`);
    return rows.filter((row) => !TENANT_COLUMN_ALLOW_LIST.includes(row.table_name));
  }

  it("enables and forces RLS with at least one policy on every tenant table", async () => {
    const tables = await tenantTables();
    expect(tables.length).toBeGreaterThan(0);
    const gaps = tables.filter((row) => !row.enabled || !row.forced || row.policies === 0).map((row) => row.table_name);
    expect(gaps).toEqual([]);
  });

  it("has an index leading with tenant_id on every tenant table", async () => {
    const missing = (await tenantTables()).filter((row) => !row.leading_index).map((row) => row.table_name);
    expect(missing).toEqual([]);
  });

  it("gives every ALL/UPDATE policy both USING and WITH CHECK, and every INSERT policy WITH CHECK", async () => {
    const { rows } = await client.query<PolicyRow>(`
      select p.polrelid::regclass::text as table_name, p.polname as policy_name, p.polcmd::text as command,
             p.polqual is not null as has_using, p.polwithcheck is not null as has_check
      from pg_policy p
      join pg_class c on c.oid = p.polrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public'`);
    const weak = rows
      .filter((row) =>
        row.command === "*" || row.command === "w" ? !row.has_using || !row.has_check
        : row.command === "a" ? !row.has_check
        : !row.has_using)
      .map((row) => `${row.table_name}.${row.policy_name}`);
    expect(weak).toEqual([]);
  });

  it("no tenant_id column is stored as text", async () => {
    const { rows } = await client.query<{ table_name: string }>(`
      select table_name from information_schema.columns
      where table_schema = 'public' and column_name = 'tenant_id' and data_type = 'text'`);
    expect(rows.map((row) => row.table_name)).toEqual([]);
  });

  it(`isolates tenants for ${RUNTIME_GROUP_ROLE} (read, insert and update across tenants are refused)`, async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const userA = `rls-test-${randomUUID()}`;
    const membershipA = randomUUID();
    await client.query("begin");
    try {
      await client.query(`insert into tenants (id, name, slug) values ($1, 'RLS A', $3), ($2, 'RLS B', $4)`,
        [tenantA, tenantB, `rls-a-${tenantA}`, `rls-b-${tenantB}`]);
      await client.query(`insert into "user" (id, name, email) values ($1, 'RLS user', $2)`, [userA, `${userA}@example.invalid`]);
      await client.query(`insert into memberships (id, tenant_id, user_id, role, status) values ($1, $2, $3, 'owner', 'active')`,
        [membershipA, tenantA, userA]);
      await client.query(`insert into shift_master (tenant_id, status) values ($1, 'active'), ($2, 'active')`, [tenantA, tenantB]);

      await client.query(`set local role ${RUNTIME_GROUP_ROLE}`);
      const { rows: role } = await client.query<{ bypass: boolean }>(
        "select rolbypassrls as bypass from pg_roles where rolname = current_user");
      expect(role[0]?.bypass).toBe(false);
      await client.query(
        "select set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true), set_config('app.membership_id', $3, true)",
        [userA, tenantA, membershipA]);

      const visible = await client.query<{ tenant_id: string }>(
        "select tenant_id::text from shift_master where tenant_id = any($1::uuid[])", [[tenantA, tenantB]]);
      expect(visible.rows.map((row) => row.tenant_id)).toEqual([tenantA]);

      const tenantsSeen = await client.query("select id from tenants where id = $1", [tenantB]);
      expect(tenantsSeen.rowCount).toBe(0);

      const moved = await client.query("update shift_master set status = 'moved' where tenant_id = $1", [tenantB]);
      expect(moved.rowCount).toBe(0);

      await client.query("savepoint cross_insert");
      await expect(client.query("insert into shift_master (tenant_id) values ($1)", [tenantB])).rejects.toThrow(/row-level security/);
      await client.query("rollback to savepoint cross_insert");

      await client.query("savepoint cross_reassign");
      await expect(client.query("update shift_master set tenant_id = $1 where tenant_id = $2", [tenantB, tenantA]))
        .rejects.toThrow(/row-level security/);
      await client.query("rollback to savepoint cross_reassign");

      // Without tenant context nothing is visible.
      await client.query("select set_config('app.tenant_id', '', true), set_config('app.membership_id', '', true)");
      const none = await client.query("select 1 from shift_master where tenant_id = any($1::uuid[])", [[tenantA, tenantB]]);
      expect(none.rowCount).toBe(0);
    } finally {
      await client.query("rollback");
    }
  });
});
