import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Pool } from "pg";
import { diffFingerprints, rlsGapFailure, tenantTablesWithoutRls } from "./schema-fingerprint";

describe("diffFingerprints", () => {
  it("reports only differing categories", () => {
    const a = { tables: ["x", "y"], columns: ["c"] };
    const b = { tables: ["y", "z"], columns: ["c"], roles: ["r"] };
    expect(diffFingerprints(a, b)).toEqual({ tables: { onlyA: ["x"], onlyB: ["z"] }, roles: { onlyA: [], onlyB: ["r"] } });
  });
  it("is empty for identical fingerprints", () => {
    expect(diffFingerprints({ a: ["1"] }, { a: ["1"] })).toEqual({});
  });
});

const REMAINING = ["contractor_workforce", "job_requisitions", "location_master", "performance_reviews", "project_workforce", "roster_schedule", "shift_master", "statutory_register", "tenant_configuration_values"];

describe("tenant tables without RLS", () => {
  it("reports a failure only when the list is non-empty", () => {
    expect(rlsGapFailure([])).toBeNull();
    expect(rlsGapFailure(["a", "b"])).toContain("a, b");
  });
  it("migration 0047 enables and forces RLS with a tenant policy on every remaining table and is journalled", () => {
    const sql = readFileSync("db/migrations/0047_rls_remaining_tenant_tables.sql", "utf8");
    for (const t of REMAINING) {
      expect(sql).toContain(`ALTER TABLE IF EXISTS ${t} ENABLE ROW LEVEL SECURITY`);
      expect(sql).toContain(`ALTER TABLE IF EXISTS ${t} FORCE ROW LEVEL SECURITY`);
      expect(sql).toContain(`DROP POLICY IF EXISTS ${t}_isolate ON ${t}`);
      expect(sql).toContain(`CREATE POLICY ${t}_isolate ON ${t}`);
    }
    const journal = JSON.parse(readFileSync("db/migrations/meta/_journal.json", "utf8")) as { entries: { idx: number; tag: string }[] };
    // 0047 is journalled, and the journal stays a gap-free sequence as later migrations are added.
    expect(journal.entries.some((entry) => entry.tag.startsWith("0047_"))).toBe(true);
    journal.entries.forEach((entry, index) => expect(entry.idx).toBe(index));
  });
  const local = process.env.TEST_LOCAL_PG_URL;
  it.runIf(Boolean(local && /(localhost|127\.0\.0\.1)[:/]/.test(local)))("a replayed local database has no tenant table without RLS", async () => {
    const pool = new Pool({ connectionString: local });
    try { expect(await tenantTablesWithoutRls(pool)).toEqual([]); } finally { await pool.end(); }
  });
});
