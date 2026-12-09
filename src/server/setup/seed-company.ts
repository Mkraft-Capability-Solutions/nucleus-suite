import { describeFresh, guardFreshTarget } from "./fresh-database";
import { describeTarget, guardTarget } from "./pipeline";

/** Defaults of `npm run seed:company`: the platform's own company. */
export const COMPANY_DEFAULTS = {
  name: "Nucleus Suite Pvt. Ltd.",
  emailDomain: "nucleus.com",
  headcount: 180,
  timezone: "Asia/Kolkata",
  currency: "INR",
  country: "IN",
  ownerLocalPart: "superadmin",
  modules: ["core", "operational", "gaps"],
} as const;

/** The two companies a first-time setup creates (`--all-defaults`). The owner is the platform superadmin for both: users are never invented. */
export type DefaultCompany = { key: string; name: string; slug: string; emailDomain: string; headcount: number; expatShare: number; ownerEmail: string; scenario: "standard" | "full" };
export const DEFAULT_COMPANIES: readonly DefaultCompany[] = [
  { key: "nucleus-hrms", name: "Nucleus HRMS Solution Pvt. Ltd.", slug: "nucleus-hrms", emailDomain: "nucleus.com", headcount: 180, expatShare: 0.08, ownerEmail: "superadmin@nucleus.com", scenario: "standard" },
  { key: "nucleus-demo", name: "Nucleus Demo Pvt. Ltd.", slug: "nucleus-demo", emailDomain: "demo.nucleus.com", headcount: 240, expatShare: 0.15, ownerEmail: "superadmin@nucleus.com", scenario: "full" },
] as const;

export function defaultCompany(key: string): DefaultCompany | undefined {
  return DEFAULT_COMPANIES.find((c) => c.key === key || c.slug === key);
}

export type SeedCompanyFlags = { dryRun: boolean; companyExists: boolean; hasOwnerUser: boolean; masterDataMissing: boolean; employeeCount: number; headcount: number; knowledge: boolean };
export type SeedCompanyStep = { id: "create_company" | "master_data" | "demo_seed" | "existing_users" | "fill_empty" | "knowledge" | "coverage"; run: boolean; detail: string };

/** "Nucleus Suite Pvt. Ltd." -> "nucleus-suite": drops the legal-form suffix, lower-cases, hyphenates. */
export function slugFromName(name: string): string {
  const base = name.toLowerCase().replace(/\b(pvt|private|ltd|limited|llp|inc|llc|corp|corporation|co)\b\.?/g, " ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return base.slice(0, 80);
}

/** Ordered, idempotent steps; what is already present is skipped. */
export function planSeedCompany(f: SeedCompanyFlags): SeedCompanyStep[] {
  return [
    { id: "create_company", run: !f.companyExists, detail: f.companyExists ? "company exists: continue from it" : f.hasOwnerUser ? "createPlatformTenant (roles, entitlements, owner membership, audit)" : "blocked: the owner user does not exist (run npm run db:fresh first)" },
    { id: "master_data", run: f.masterDataMissing, detail: f.masterDataMissing ? "country defaults: entity, departments, locations, grades, leave types, pay components" : "present" },
    { id: "demo_seed", run: f.employeeCount < f.headcount, detail: f.employeeCount < f.headcount ? `employees ${f.employeeCount} -> ${f.headcount}, then operational and gap fillers` : `already ${f.employeeCount} employees; fillers re-run (idempotent)` },
    { id: "existing_users", run: true, detail: "employee record and membership for existing users on the e-mail domain" },
    { id: "fill_empty", run: true, detail: "derived rows (GL lines, statutory returns, integration connections)" },
    { id: "knowledge", run: f.knowledge, detail: f.knowledge ? "assistant knowledge sync" : "not installed: skipped" },
    { id: "coverage", run: true, detail: "tables with no rows for the company, with reasons" },
  ];
}

/** Refuses the old us-east-2 host and an unconfirmed production target; returns the message or null. */
export function targetProblem(url: string, env: Readonly<Record<string, string | undefined>>, iKnow: boolean): string | null {
  const fresh = guardFreshTarget(describeFresh(url));
  if (fresh.ok === false) return fresh.reason;
  const guard = guardTarget(describeTarget(url, env), iKnow);
  return guard.ok === false ? guard.reason : null;
}
