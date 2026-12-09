import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { RUNTIME_GROUP_ROLE } from "@/lib/db/runtime-role";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: {} }));
vi.mock("@/server/platform/access", () => ({ tenantTx: vi.fn(), uuidOrNull: (value: string | null) => value }));

const { auditTrailStatements, employeeMasterStatements, headcountStatement, upsertViewStatement } = await import("./repository");

/**
 * Report library tenancy (rule NEW_TENANCY-RLS): the report_* tables hide every other tenant's rows from
 * `app_runtime`, refuse cross-tenant writes, and the report queries that read tenant data run clean against the real
 * schema and see only their own tenant's rows.
 *
 * Opt-in like src/lib/db/rls-coverage.test.ts: set TEST_LOCAL_PG_URL to a throwaway LOCAL database migrated with
 * db/migrations (through 0083). Non-local hosts are refused. Everything is written inside a transaction and rolled back.
 */
const URL_VALUE = process.env.TEST_LOCAL_PG_URL?.trim() ?? "";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const isLocal = (connectionString: string): boolean => {
  try { return LOCAL_HOSTS.has(new URL(connectionString).hostname); } catch { return false; }
};
const ENABLED = URL_VALUE !== "" && isLocal(URL_VALUE);

describe.skipIf(!ENABLED)("report library tenancy (TEST_LOCAL_PG_URL)", { timeout: 60_000 }, () => {
  const client = new Client({ connectionString: URL_VALUE });
  beforeAll(async () => { await client.connect(); });
  afterAll(async () => { await client.end(); });

  it("keeps runs, favourites and saved views inside the caller's tenant", async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const userA = `rls-test-${randomUUID()}`;
    const membershipA = randomUUID();
    const membershipB = randomUUID();
    await client.query("begin");
    try {
      await client.query(`insert into tenants (id, name, slug) values ($1, 'RLS A', $3), ($2, 'RLS B', $4)`, [tenantA, tenantB, `rls-a-${tenantA}`, `rls-b-${tenantB}`]);
      await client.query(`insert into "user" (id, name, email) values ($1, 'RLS user', $2)`, [userA, `${userA}@example.invalid`]);
      await client.query(`insert into memberships (id, tenant_id, user_id, role, status) values ($1, $2, $3, 'owner', 'active')`, [membershipA, tenantA, userA]);
      for (const [tenant, member] of [[tenantA, membershipA], [tenantB, membershipB]] as const) {
        await client.query(`insert into report_runs (tenant_id, membership_id, report_id, kind) values ($1, $2, 'employee_master', 'run')`, [tenant, member]);
        await client.query(`insert into report_favourites (tenant_id, membership_id, report_id) values ($1, $2, 'employee_master')`, [tenant, member]);
        const view = upsertViewStatement(tenant, member, { reportId: "employee_master", name: "Plant", filters: { department: "Plant" } });
        await client.query(view.text, view.params);
      }

      await client.query(`set local role ${RUNTIME_GROUP_ROLE}`);
      await client.query("select set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true), set_config('app.membership_id', $3, true)", [userA, tenantA, membershipA]);
      const tenants = [tenantA, tenantB];
      for (const table of ["report_runs", "report_favourites", "report_saved_views"]) {
        const seen = await client.query<{ tenant_id: string }>(`select tenant_id::text from ${table} where tenant_id = any($1::uuid[])`, [tenants]);
        expect(seen.rows.map((row) => row.tenant_id), table).toEqual([tenantA]);
        const moved = await client.query(`update ${table} set report_id = 'moved' where tenant_id = $1`, [tenantB]);
        expect(moved.rowCount, table).toBe(0);
        const removed = await client.query(`delete from ${table} where tenant_id = $1`, [tenantB]);
        expect(removed.rowCount, table).toBe(0);
      }

      await client.query("savepoint cross_insert");
      await expect(client.query(`insert into report_runs (tenant_id, membership_id, report_id, kind) values ($1, $2, 'employee_master', 'run')`, [tenantB, membershipB]))
        .rejects.toThrow(/row-level security/);
      await client.query("rollback to savepoint cross_insert");

      // Saving a view under the same name again replaces it (one row), it does not add a second.
      const again = upsertViewStatement(tenantA, membershipA, { reportId: "employee_master", name: "PLANT", filters: { department: "Office" } });
      const saved = await client.query<{ name: string; filters: { department: string } }>(again.text, again.params);
      expect(saved.rows[0]).toMatchObject({ name: "PLANT", filters: { department: "Office" } });
      const views = await client.query("select 1 from report_saved_views where tenant_id = $1", [tenantA]);
      expect(views.rowCount).toBe(1);

      await client.query("select set_config('app.tenant_id', '', true), set_config('app.membership_id', '', true)");
      const none = await client.query("select 1 from report_runs where tenant_id = any($1::uuid[])", [tenants]);
      expect(none.rowCount).toBe(0);
    } finally {
      await client.query("rollback");
    }
  });

  it("runs the employee master, headcount and audit trail queries against the real schema, scoped to the tenant", async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const userA = `rls-test-${randomUUID()}`;
    const membershipA = randomUUID();
    await client.query("begin");
    try {
      await client.query(`insert into tenants (id, name, slug) values ($1, 'RLS A', $3), ($2, 'RLS B', $4)`, [tenantA, tenantB, `rls-a-${tenantA}`, `rls-b-${tenantB}`]);
      await client.query(`insert into "user" (id, name, email) values ($1, 'RLS user', $2)`, [userA, `${userA}@example.invalid`]);
      await client.query(`insert into memberships (id, tenant_id, user_id, role, status) values ($1, $2, $3, 'owner', 'active')`, [membershipA, tenantA, userA]);
      for (const [tenant, action] of [[tenantA, "reports.test_a"], [tenantB, "reports.test_b"]] as const) {
        await client.query(`insert into audit_events (tenant_id, action, entity_type, entity_id) values ($1, $2, 'report_run', 'x')`, [tenant, action]);
      }

      await client.query(`set local role ${RUNTIME_GROUP_ROLE}`);
      await client.query("select set_config('app.user_id', $1, true), set_config('app.tenant_id', $2, true), set_config('app.membership_id', $3, true)", [userA, tenantA, membershipA]);

      const audit = auditTrailStatements(tenantA, { filters: { search: "reports.test" }, actors: { userIds: [userA], seesPlatformActions: true }, limit: 25, offset: 0 });
      const count = await client.query<{ total: number }>(audit.count.text, audit.count.params);
      expect(count.rows[0]?.total).toBe(1);
      const page = await client.query<{ action: string; occurred_at: string }>(audit.page.text, audit.page.params);
      expect(page.rows.map((row) => row.action)).toEqual(["reports.test_a"]);
      expect(page.rows[0]?.occurred_at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);

      const master = employeeMasterStatements(tenantA, { employeeIds: [randomUUID()], filters: { department: "Plant", status: "active", search: "a" }, limit: 25, offset: 0 });
      expect((await client.query<{ total: number }>(master.count.text, master.count.params)).rows[0]?.total).toBe(0);
      expect((await client.query(master.page.text, master.page.params)).rowCount).toBe(0);

      const headcount = headcountStatement(tenantA, { employeeIds: [randomUUID()], filters: { location: "Pune" } });
      expect((await client.query(headcount.text, headcount.params)).rowCount).toBe(0);
    } finally {
      await client.query("rollback");
    }
  });
});
