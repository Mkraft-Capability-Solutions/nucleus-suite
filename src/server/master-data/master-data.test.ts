import { describe, expect, it } from "vitest";
import type { Db } from "../demo-data/db";
import { classifyTable, emptyReason, fillTargets } from "../setup/table-catalog";
import { confirmed, describeTarget, guardTarget, journalDrift, pendingMigrations, planSetup } from "../setup/pipeline";
import { applyMasterPlan } from "./apply";
import { buildMasterPlan, MASTER_TABLE_ORDER, planSummary } from "./plan";
import { defaultProfile, masterProfileSchema } from "./profile";

const profile = () => defaultProfile({ tenantSlug: "acme", legalName: "Acme Industries Pvt Ltd", country: "IN", currency: "INR", timezone: "Asia/Kolkata" }, 2026);

describe("master profile", () => {
  it("default profile validates", () => {
    expect(masterProfileSchema.safeParse(profile()).success).toBe(true);
  });
  it("rejects duplicate codes and a default locale outside the list", () => {
    const p = profile();
    p.departments.push({ ...p.departments[0]! });
    p.defaultLocale = "fr";
    const issues = masterProfileSchema.safeParse(p).error?.issues.map((i) => i.path.join(".")) ?? [];
    expect(issues).toEqual(expect.arrayContaining(["departments", "defaultLocale"]));
  });
  it("rejects an invalid timezone", () => {
    expect(masterProfileSchema.safeParse({ ...profile(), timezone: "Mars/Olympus" }).success).toBe(false);
  });
});

describe("buildMasterPlan", () => {
  it("is deterministic and ordered parents-first", () => {
    const a = buildMasterPlan(profile());
    expect(buildMasterPlan(profile())).toEqual(a);
    const order = MASTER_TABLE_ORDER as readonly string[];
    const indexes = a.rows.map((r) => order.indexOf(r.table));
    expect(indexes.every((v, i) => v >= 0 && (i === 0 || v >= indexes[i - 1]!))).toBe(true);
  });
  it("plans holidays per year and one tenant_settings row", () => {
    const summary = Object.fromEntries(planSummary(buildMasterPlan(profile())).map((s) => [s.table, s.rows]));
    expect(summary.holidays).toBe(10);
    expect(summary.tenant_settings).toBe(1);
    expect(summary.legal_entities).toBe(1);
  });
  it("links child entities to the root", () => {
    const p = profile();
    p.entities.push({ code: "LE-SUB", name: "Acme Sub", kind: "subsidiary" });
    const sub = buildMasterPlan(p).rows.find((r) => r.table === "legal_entities" && r.code === "LE-SUB");
    expect(sub?.refs.parent_legal_entity_id).toEqual({ kind: "row", table: "legal_entities", code: p.entities[0]!.code });
  });
});

describe("applyMasterPlan", () => {
  it("dry run issues only selects and reports every row as pending", async () => {
    const statements: string[] = [];
    const db: Db = { query: async (text) => { statements.push(text.trim().split(/\s+/)[0]!.toLowerCase()); return { rows: [], rowCount: 0 }; } };
    const plan = buildMasterPlan(profile());
    const result = await applyMasterPlan(db, "t1", plan, false);
    expect(new Set(statements)).toEqual(new Set(["select"]));
    expect(result.tables.reduce((s, t) => s + t.planned, 0)).toBe(plan.rows.length);
    expect(result.tables.every((t) => t.inserted === 0 && t.existing === 0)).toBe(true);
  });
  it("never inserts a row that already exists", async () => {
    let inserts = 0;
    const db: Db = { query: async (text) => { if (/^\s*(insert|with)/i.test(text)) inserts++; return { rows: [{ "?column?": 1 }], rowCount: 1 } as never; } };
    const result = await applyMasterPlan(db, "t1", buildMasterPlan(profile()), true);
    expect(inserts).toBe(0);
    expect(result.tables.every((t) => t.existing === t.planned)).toBe(true);
  });
});

describe("setup pipeline", () => {
  it("describes targets without credentials and flags production", () => {
    const local = describeTarget("postgresql://u:p@localhost:5432/nucleus_hrms", {});
    expect(local).toEqual({ host: "localhost", database: "nucleus_hrms", environment: "local" });
    expect(describeTarget("postgresql://u:p@db.example.net/app_prod", {}).environment).toBe("production");
    expect(describeTarget("postgresql://u:p@db.example.net/app", { VERCEL_ENV: "production" }).environment).toBe("production");
    expect(describeTarget("postgresql://u:p@db.example.net/app", {}).environment).toBe("remote");
    expect(JSON.stringify(local)).not.toContain(":p@");
  });
  it("guards production unless --i-know", () => {
    const prod = { host: "h", database: "d", environment: "production" as const };
    expect(guardTarget(prod, false).ok).toBe(false);
    expect(guardTarget(prod, true).ok).toBe(true);
  });
  it("accepts only y/yes", () => {
    expect(confirmed("Y")).toBe(true);
    expect(confirmed("yes ")).toBe(true);
    expect(confirmed("")).toBe(false);
    expect(confirmed("no")).toBe(false);
  });
  it("treats journal entries newer than the last applied as pending", () => {
    const journal = [{ idx: 0, when: 10, tag: "a" }, { idx: 1, when: 20, tag: "b" }, { idx: 2, when: 30, tag: "c" }];
    expect(pendingMigrations(journal, [10, "20"]).map((e) => e.tag)).toEqual(["c"]);
    expect(pendingMigrations(journal, []).length).toBe(3);
  });
  it("flags SQL files missing from the journal and journal entries without a file", () => {
    const journal = [{ idx: 0, when: 1, tag: "0000_a" }, { idx: 1, when: 2, tag: "0001_b" }];
    expect(journalDrift(["0000_a.sql", "0001_b.sql"], journal)).toEqual({ unjournaled: [], missingFiles: [] });
    expect(journalDrift(["0000_a.sql", "0002_c.sql"], journal)).toEqual({ unjournaled: ["0002_c"], missingFiles: ["0001_b"] });
  });
  it("keeps the step order and skips idle steps", () => {
    const steps = planSetup({ pendingMigrations: 0, tenantsWithoutMaster: ["a"], blankTenants: [], fillTables: 3, readModelRefresh: false }, { dryRun: true, skipDemo: false, skipMaster: false });
    expect(steps.map((s) => s.id)).toEqual(["confirm_target", "migrate", "sync_ui_config", "master_data", "demo_tenants", "fill_empty", "read_models", "knowledge", "coverage"]);
    expect(steps.filter((s) => s.run).map((s) => s.id)).toEqual(["confirm_target", "sync_ui_config", "master_data", "fill_empty", "knowledge", "coverage"]);
  });
});

describe("table catalog", () => {
  it("classifies representative tables", () => {
    expect(classifyTable("countries", false)).toBe("global_reference");
    expect(classifyTable("user", false)).toBe("platform_identity");
    expect(classifyTable("leave_types", true)).toBe("tenant_master");
    expect(classifyTable("leave_policies", true)).toBe("tenant_config");
    expect(classifyTable("transactional_outbox", true)).toBe("system_runtime");
    expect(classifyTable("leave_requests", true)).toBe("transactional");
  });
  it("gives reasons for unseedable tables and targets the rest", () => {
    expect(emptyReason("api_keys", "system_runtime")).toBe("secret_material");
    expect(emptyReason("resource_grants", "tenant_config")).toBe("access_grant");
    const targets = fillTargets([
      { table: "leave_requests", hasTenant: true, total: 1, emptyTenants: ["x"] },
      { table: "idempotency_keys", hasTenant: true, total: 0, emptyTenants: ["x"] },
      { table: "employees", hasTenant: true, total: 5, emptyTenants: [] },
    ]);
    expect(targets.map((t) => t.table)).toEqual(["leave_requests"]);
  });
});
