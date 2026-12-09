import { describe, expect, it } from "vitest";
import { authorize } from "@/server/identity/authorization";
import { ReportBuilder } from "@/server/demo-data/report";
import { type Db } from "@/server/demo-data/db";
import { parseDemoOptions } from "@/server/demo-data/options";
import { roleForUser, seedExistingUsers, splitName } from "@/server/demo-data/existing-users";
import { COMPANY_DEFAULTS, planSeedCompany, slugFromName, targetProblem } from "./seed-company";

const flags = { dryRun: false, companyExists: false, hasOwnerUser: true, masterDataMissing: true, employeeCount: 0, headcount: 180, knowledge: true };

describe("seed:company planner", () => {
  it("derives the slug and defaults of the platform company", () => {
    expect(slugFromName(COMPANY_DEFAULTS.name)).toBe("nucleus-suite");
    expect(COMPANY_DEFAULTS.emailDomain).toBe("nucleus.com");
  });
  it("skips what already exists so a re-run continues", () => {
    const steps = planSeedCompany({ ...flags, companyExists: true, masterDataMissing: false, employeeCount: 180 });
    expect(steps.find((s) => s.id === "create_company")?.run).toBe(false);
    expect(steps.find((s) => s.id === "master_data")?.run).toBe(false);
    expect(steps.find((s) => s.id === "demo_seed")?.run).toBe(false);
    expect(planSeedCompany(flags).find((s) => s.id === "create_company")?.run).toBe(true);
  });
  it("refuses the old Ohio host and unconfirmed production", () => {
    expect(targetProblem("postgresql://u:p@ep-a.us-east-2.aws.neon.tech/db", {}, false)).toMatch(/us-east-2/);
    expect(targetProblem("postgresql://u:p@ep-a.ap-southeast-1.aws.neon.tech/prod", {}, false)).toMatch(/production/);
    expect(targetProblem("postgresql://u:p@localhost:5432/tmp", {}, false)).toBeNull();
  });
});

describe("existing users", () => {
  it("maps roles: owner, admin template, everybody else self-service", () => {
    const owner = "superadmin@nucleus.com";
    expect(roleForUser(owner, owner).code).toBe("owner");
    expect(roleForUser("admin@nucleus.com", owner).code).toBe("hr-manager");
    expect(roleForUser("demo@nucleus.com", owner).code).toBe("employee");
    expect(roleForUser("platform@nucleus.com", owner).code).toBe("employee");
  });
  it("splits names and validates the e-mail domain option", () => {
    expect(splitName("Asha Rao Iyer", "a@x.com")).toEqual({ first: "Asha", last: "Rao Iyer" });
    expect(splitName("Demo", "d@x.com")).toEqual({ first: "Demo", last: "Demo" });
    const base = { mode: "seed", scope: { kind: "tenant", tenantSlug: "t" } };
    expect(parseDemoOptions({ ...base, emailDomain: "Nucleus.com" }).emailDomain).toBe("nucleus.com");
    expect(() => parseDemoOptions({ ...base, emailDomain: "not a host" })).toThrow();
    expect(parseDemoOptions(base).linkExistingUsers).toBe(false);
  });
  const fake = (users: unknown[], log: string[]): Db => ({
    async query<T>(text: string) {
      log.push(text.trim().split(/\s+/).slice(0, 3).join(" "));
      if (/from "user" u/.test(text)) return { rows: users as T[], rowCount: users.length };
      if (/from roles/.test(text)) return { rows: [{ id: "role-1" }] as T[], rowCount: 1 };
      if (/insert into people/.test(text)) return { rows: [{ id: "person-1" }] as T[], rowCount: 1 };
      if (/select role from memberships/.test(text)) return { rows: [{ role: "owner" }] as T[], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  });
  const template = { department: "D", designation: "X", level: 6, location: "L", legalEntityId: "le", currency: "INR", basicMinor: 1, joining: "2020-01-01", managerId: null, grade: "A" };
  it("is idempotent: a user who already has an employee and a link creates nothing", async () => {
    const log: string[] = [];
    const user = { userId: "u1", name: "Sup", email: "superadmin@nucleus.com", membershipId: "m1", membershipEmployeeId: "e1", employeeId: "e1" };
    const out = await seedExistingUsers(fake([user], log), "t", "nucleus.com", true, template, (n) => `E${n}`, 0, "b", new ReportBuilder({} as never));
    expect(out.employees).toBe(0);
    expect(log.some((l) => l.startsWith("insert into"))).toBe(false);
  });
  it("creates the employee, the membership and the link only when asked", async () => {
    const user = { userId: "u2", name: "Demo User", email: "demo@nucleus.com", membershipId: null, membershipEmployeeId: null, employeeId: null };
    const off: string[] = []; const on: string[] = [];
    const without = await seedExistingUsers(fake([user], off), "t", "nucleus.com", false, template, (n) => `E${n}`, 0, "b", new ReportBuilder({} as never));
    const withLink = await seedExistingUsers(fake([user], on), "t", "nucleus.com", true, template, (n) => `E${n}`, 0, "b", new ReportBuilder({} as never));
    expect(without.employees).toBe(1); expect(without.needMembership).toEqual(["demo@nucleus.com"]); expect(without.memberships).toBe(0);
    expect(withLink.memberships).toBe(1); expect(withLink.roles[0]).toMatchObject({ role: "employee", created: true });
  });
});

describe("access context", () => {
  it("a membership resolves its own company only", () => {
    const context = { actorUserId: "u", membershipId: "m", tenantId: "t1", roles: ["owner"], permissions: ["employee.read"] };
    expect(authorize(context, { action: "employee.read", resource: { tenantId: "t1" } }).allowed).toBe(true);
    expect(authorize(context, { action: "employee.read", resource: { tenantId: "t2" } }).allowed).toBe(false);
  });
});
