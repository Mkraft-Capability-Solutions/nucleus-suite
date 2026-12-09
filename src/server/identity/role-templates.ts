/**
 * System-managed tenant roles and the permissions each one gets.
 *
 * Patterns use SQL LIKE syntax and are matched against `permissions.permission_key`, so a permission
 * added to the catalogue later is picked up by the matching templates. Migration
 * 0028_role_templates.sql applies the same templates to existing organisations; keep both in step.
 * The owner role is not listed: owners hold every permission (see tenant-context.ts).
 */
export type RoleTemplate = { code: string; name: string; include: readonly string[]; exclude: readonly string[] };

/** Tenant role codes no custom role may take (ADR NEW_0018 §5): they normalise to owner/admin or a platform role. */
export const RESERVED_ROLE_CODES: readonly string[] = ["owner", "admin", "superadmin", "super_admin", "platformowner", "platform_owner"];
export const isReservedRoleCode = (code: string) => {
  const normalised = code.toLowerCase().replace(/[-_]/g, "");
  return normalised.startsWith("platform") || RESERVED_ROLE_CODES.some((reserved) => reserved.replace(/[-_]/g, "") === normalised);
};

/**
 * Permissions another permission implies (migration 0080): whoever manages roles must be able to read them, or the
 * Access Control Studio, RBAC tab and role preview refuse the role-template owner.
 */
export const IMPLIED_PERMISSIONS: Readonly<Record<string, readonly string[]>> = { "role.manage": ["role.read"] };

/** The keys plus every permission they imply, de-duplicated, order kept. */
export function withImpliedPermissions(keys: readonly string[]): string[] {
  return [...new Set(keys.flatMap((key) => [key, ...(IMPLIED_PERMISSIONS[key] ?? [])]))];
}

export const ROLE_TEMPLATES: readonly RoleTemplate[] = [
  {
    // Tenant administrator (ADR NEW_0018 L3): every HRMS feature of its own company; never the platform console.
    code: "hr-admin",
    name: "HR Admin",
    include: ["%"],
    exclude: [],
  },
  {
    code: "hr-manager",
    name: "HR Manager",
    include: ["%"],
    exclude: ["payroll.%", "tenant.manage", "loan.director.approve", "integration.sync", "compliance.filing.approve"],
  },
  {
    code: "payroll-admin",
    name: "Payroll Admin",
    include: [
      "payroll.%", "loan.%", "compliance.%", "tenant.read", "employee.read", "employee.bank.read", "employee.tax.read",
      "attendance.read", "leave.read", "audit.read", "membership.read", "role.read", "workforce.travel.read",
      "workforce.travel.approve", "integration.sync", "document.self.%",
    ],
    exclude: [],
  },
  {
    code: "manager",
    name: "Manager",
    include: [
      "tenant.read", "employee.read", "attendance.read", "attendance.self.%", "leave.read", "leave.approve",
      "hr.helpdesk.self.%", "hr.helpdesk.team.%", "workforce.%.self.%", "workforce.%.team.%", "document.self.%",
    ],
    exclude: [],
  },
  {
    code: "employee",
    name: "Employee",
    include: ["tenant.read", "employee.read", "attendance.read", "leave.read", "attendance.self.%", "hr.helpdesk.self.%", "workforce.%.self.%", "document.self.%"],
    exclude: [],
  },
  {
    // Approves money movements; segregation of duties: cannot prepare or run payroll.
    code: "finance-approver",
    name: "Finance Approver",
    include: [
      "tenant.read", "employee.read", "payroll.read", "payroll.rate.read", "payroll.accounting", "payroll.settlement",
      "loan.%", "compliance.filing.approve", "leave.encashment", "workforce.travel.read", "workforce.travel.approve",
      "audit.read", "attendance.self.%", "hr.helpdesk.self.%", "workforce.%.self.%", "document.self.%",
    ],
    exclude: ["payroll.run"],
  },
  {
    // Read-only audit and reports; no writes, no health or birth-date data.
    code: "auditor",
    name: "Auditor",
    include: ["%.read", "audit.read"],
    exclude: ["employee.health.read", "employee.birthdate.read"],
  },
  // Workflow routing targets (ADR-0016, migration 0066).
  {
    code: "time-office",
    name: "Time Office",
    include: ["tenant.read", "employee.read", "attendance.%", "leave.read", "audit.read", "hr.helpdesk.self.%", "workforce.%.self.%", "workforce.field.read", "document.self.%"],
    exclude: [],
  },
  {
    code: "it-admin",
    name: "IT Admin",
    include: [
      "tenant.read", "employee.read", "membership.read", "membership.manage", "role.read", "integration.sync", "audit.read",
      "attendance.self.%", "hr.helpdesk.self.%", "workforce.%.self.%", "document.self.%",
    ],
    exclude: [],
  },
  {
    code: "asset-admin",
    name: "Asset Admin",
    include: ["tenant.read", "employee.read", "workforce.assets.%", "audit.read", "attendance.self.%", "hr.helpdesk.self.%", "workforce.%.self.%", "document.self.%"],
    exclude: [],
  },
];
