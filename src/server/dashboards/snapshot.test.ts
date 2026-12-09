import { beforeEach, describe, expect, it, vi } from "vitest";

type Stmt = { text: string; values: unknown[] };
type Row = { tenant_id: string; dashboard: string; scope_key: string; payload: unknown; refreshed_at: string; dirty_at: string | null };

// In-memory dash_snapshot with the RLS rule applied: a transaction only sees its own tenant's rows.
const table = new Map<string, Row>();
const state = { failWith: null as null | { code: string } };

vi.mock("next/server", () => ({ after: (task: () => Promise<void>) => { void task(); } }));
vi.mock("@/lib/db", () => ({
  sqlClient: (strings: TemplateStringsArray, ...values: unknown[]): Stmt => ({ text: strings.join("?"), values }),
}));
vi.mock("@/server/platform/access", () => ({
  tenantTx: async (access: { tenantId: string }, statements: Stmt[]) => {
    if (state.failWith) throw state.failWith;
    return statements.map(({ text, values }) => {
      if (text.includes("insert into dash_snapshot")) {
        const [tenantId, dashboard, scopeKey, payload] = values as [string, string, string, string];
        if (tenantId !== access.tenantId) throw new Error("RLS WITH CHECK violation");
        table.set(`${tenantId}|${dashboard}|${scopeKey}`, {
          tenant_id: tenantId, dashboard, scope_key: scopeKey, payload: JSON.parse(payload), refreshed_at: new Date().toISOString(), dirty_at: null,
        });
        return [];
      }
      const [tenantId, dashboard, scopeKey] = values as [string, string, string];
      const row = table.get(`${tenantId}|${dashboard}|${scopeKey}`);
      return row && row.tenant_id === access.tenantId ? [row] : [];
    });
  },
}));

const { readDashboard } = await import("./snapshot");
const { decideSnapshot, snapshotScopeKey } = await import("./snapshot-scope");

const access = (tenantId: string, membershipId: string) =>
  ({ tenantId, context: { tenantId, membershipId, actorUserId: `u-${membershipId}`, employeeId: null, roles: [], permissions: [] } }) as never;

// Live compute stand-in: the payload depends on tenant and slice, like the real builders.
const compute = vi.fn(async (a: { tenantId: string; context: { membershipId: string } }) => ({
  tenant: a.tenantId,
  slice: a.context.membershipId,
  generatedAt: "2026-11-25T00:00:00.000Z",
  headcount: { value: a.tenantId.length * 7, available: true },
}));

beforeEach(() => {
  table.clear();
  compute.mockClear();
  state.failWith = null;
});

describe("dashboard read model", () => {
  it("regression: a payload built on a failed feed is served but never cached, so the next read recomputes", async () => {
    const partial = vi.fn(async () => ({ generatedAt: "2026-11-25T00:00:00.000Z", unavailableSources: [{ name: "directory", message: "unavailable", failed: true }] }));
    const first = await readDashboard(access("tenant-a", "m1"), "people-command-centre", partial);
    const second = await readDashboard(access("tenant-a", "m1"), "people-command-centre", partial);
    expect(first.snapshot).toBe("live");
    expect(second.snapshot).toBe("live");
    expect(partial).toHaveBeenCalledTimes(2);
    expect(table.size).toBe(0);
  });

  it("caches a payload whose feeds are only empty or unsupported (no failure)", async () => {
    const empty = vi.fn(async () => ({ generatedAt: "2026-11-25T00:00:00.000Z", unavailableSources: [{ name: "skills", message: "No evidence yet." }] }));
    await readDashboard(access("tenant-a", "m1"), "manager-cockpit", empty);
    expect((await readDashboard(access("tenant-a", "m1"), "manager-cockpit", empty)).snapshot).toBe("fresh");
  });

  it("golden: the stored snapshot equals live compute", async () => {
    const first = await readDashboard(access("tenant-a", "m1"), "people-command-centre", compute);
    const second = await readDashboard(access("tenant-a", "m1"), "people-command-centre", compute);
    expect(first.snapshot).toBe("live");
    expect(second.snapshot).toBe("fresh");
    expect(compute).toHaveBeenCalledTimes(1);
    expect(second.payload).toEqual(JSON.parse(JSON.stringify(await compute(access("tenant-a", "m1")))));
  });

  it("never serves tenant A's snapshot to tenant B, even with an identical membership id", async () => {
    await readDashboard(access("tenant-a", "m1"), "hr-operations-console", compute);
    const other = await readDashboard(access("tenant-b", "m1"), "hr-operations-console", compute);
    expect(other.snapshot).toBe("live");
    expect(other.payload).toMatchObject({ tenant: "tenant-b" });
  });

  it("a manager never receives another manager's slice", async () => {
    await readDashboard(access("tenant-a", "manager-1"), "manager-cockpit", compute);
    const second = await readDashboard(access("tenant-a", "manager-2"), "manager-cockpit", compute);
    expect(second.snapshot).toBe("live");
    expect(second.payload).toMatchObject({ slice: "manager-2" });
  });

  it("scope keys separate dashboards, slices and days", () => {
    const base = { tenantId: "t", membershipId: "m", day: "2026-11-25" };
    expect(snapshotScopeKey("employee-home", base)).not.toBe(snapshotScopeKey("manager-cockpit", base));
    expect(snapshotScopeKey("employee-home", base)).not.toBe(snapshotScopeKey("employee-home", { ...base, membershipId: "n" }));
    expect(snapshotScopeKey("employee-home", base)).not.toBe(snapshotScopeKey("employee-home", { ...base, day: "2026-11-26" }));
  });

  it("treats a dirty mark newer than the snapshot as stale and a foreign row as missing", () => {
    const row = { tenant_id: "t", scope_key: "k", payload: {}, refreshed_at: "2026-11-25T10:00:00Z", dirty_at: "2026-11-25T10:00:05Z" };
    const now = Date.parse("2026-11-25T10:00:10Z");
    expect(decideSnapshot(row, { tenantId: "t", scopeKey: "k" }, now, 300)).toBe("stale");
    expect(decideSnapshot({ ...row, dirty_at: null }, { tenantId: "t", scopeKey: "k" }, now, 300)).toBe("fresh");
    expect(decideSnapshot({ ...row, dirty_at: null }, { tenantId: "t", scopeKey: "k" }, now + 301_000, 300)).toBe("stale");
    expect(decideSnapshot(row, { tenantId: "other", scopeKey: "k" }, now, 300)).toBe("missing");
  });

  it("falls back to live compute when the read model table does not exist", async () => {
    state.failWith = { code: "42P01" };
    const result = await readDashboard(access("tenant-a", "m1"), "employee-home", compute);
    expect(result.snapshot).toBe("live");
    expect(result.payload).toMatchObject({ tenant: "tenant-a" });
  });
});
