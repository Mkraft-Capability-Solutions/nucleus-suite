/**
 * Sign-in domain of each company (owner directive 2026-12-08). @nucleus.com belongs to the platform users only.
 * Single source for the master sheet (build-master-sheet.ts) and the domain migration (scripts/admin/company-login-domains.ts).
 */
export const PLATFORM_LOGIN_DOMAIN = "nucleus.com";

export const COMPANY_LOGIN_DOMAINS: Readonly<Record<string, string>> = {
  "nucleus-suite": "nucleusinfotech.com",
  "nucleus-hrms": "sahyadrifintech.com",
  "vindhya-components": "kaverilogistics.com",
  "vindhya-precision": "vindhyamfg.com",
};

/** Logins every company has besides its role mailboxes: the company admin and a demo account. */
export const COMPANY_STANDARD_LOGINS: ReadonlyArray<{ local: string; role: string; label: string; purpose: string }> = [
  { local: "admin", role: "owner", label: "Company Admin", purpose: "Company administrator (Workspace Owner): every screen, settings, users and access of this company." },
  { local: "demo", role: "hr-manager", label: "Demo", purpose: "Demonstration login: HR approvals, policies, exits and the people dashboards, without company settings." },
];
