import { describe, expect, it } from "vitest";
import { buildAppUrl, describeFresh, emptyReferenceTables, generatePassword, guardFreshTarget, missingEnv, planFresh, pooledHost, preflightProblems, regionOf, superadminPasswordProblem } from "./fresh-database";

const owner = "postgresql://owner:secret@ep-cool-1234.ap-southeast-1.aws.neon.tech/neondb?sslmode=require";

describe("fresh-database", () => {
  it("reads region and refuses the old Ohio host", () => {
    expect(regionOf("ep-a.us-east-2.aws.neon.tech")).toBe("us-east-2");
    expect(regionOf("localhost")).toBe("");
    expect(guardFreshTarget(describeFresh("postgresql://u:p@ep-a.us-east-2.aws.neon.tech/db")).ok).toBe(false);
    expect(guardFreshTarget(describeFresh(owner)).ok).toBe(true);
    expect(guardFreshTarget(describeFresh("postgresql://u@localhost:5432/x")).ok).toBe(true);
  });
  it("describes host, region and database only", () => {
    expect(describeFresh(owner)).toMatchObject({ host: "ep-cool-1234.ap-southeast-1.aws.neon.tech", region: "ap-southeast-1", database: "neondb" });
  });
  it("builds the pooled app URL and keeps options", () => {
    expect(pooledHost("ep-cool-1234.ap-southeast-1.aws.neon.tech")).toBe("ep-cool-1234-pooler.ap-southeast-1.aws.neon.tech");
    expect(pooledHost("ep-x-pooler.r.aws.neon.tech")).toBe("ep-x-pooler.r.aws.neon.tech");
    const url = new URL(buildAppUrl(owner, "nucleus_app", "p@ss/w", true));
    expect(url.username).toBe("nucleus_app");
    expect(decodeURIComponent(url.password)).toBe("p@ss/w");
    expect(url.hostname).toContain("-pooler");
    expect(url.searchParams.get("sslmode")).toBe("require");
    expect(new URL(buildAppUrl(owner, "a", "b", false)).hostname).not.toContain("pooler");
  });
  it("generates distinct strong passwords", () => {
    expect(generatePassword()).not.toBe(generatePassword());
    expect(generatePassword().length).toBeGreaterThanOrEqual(43);
  });
  it("validates env presence and superadmin password", () => {
    expect(missingEnv({ DATABASE_URL: "x" })).toEqual(["MIGRATION_DATABASE_URL", "MIGRATION_DATABASE_DRIVER"]);
    expect(superadminPasswordProblem("short")).not.toBeNull();
    expect(superadminPasswordProblem("a-long-enough-password")).toBeNull();
  });
  it("collects preflight problems", () => {
    const base = { missing: [], target: describeFresh(owner), userTables: 0, allowNonEmpty: false, pgMajor: 17, missingExtensions: [] };
    expect(preflightProblems(base)).toEqual([]);
    expect(preflightProblems({ ...base, userTables: 3 })).toHaveLength(1);
    expect(preflightProblems({ ...base, userTables: 3, allowNonEmpty: true })).toEqual([]);
    expect(preflightProblems({ ...base, pgMajor: 13, missingExtensions: ["btree_gist"], missing: ["DATABASE_URL"] })).toHaveLength(3);
  });
  it("plans steps in order and skips by state", () => {
    const steps = planFresh({ userTables: 0, appRoleSeparate: true, copyPlatformAdmin: false }, { dryRun: false, allowNonEmpty: false, skipSuperadmin: true });
    expect(steps.map((s) => s.id)).toEqual(["preflight", "schema", "roles", "reference", "superadmin", "platform_admin", "knowledge", "verify"]);
    expect(steps.filter((s) => !s.run).map((s) => s.id)).toEqual(["roles", "superadmin", "platform_admin"]);
  });
  it("lists empty reference tables", () => {
    expect(emptyReferenceTables({ countries: 1, currencies: 0 })).toContain("currencies");
    expect(emptyReferenceTables({ countries: 1, currencies: 0 })).not.toContain("countries");
  });
});
