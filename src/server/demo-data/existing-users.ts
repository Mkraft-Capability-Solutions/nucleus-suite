import { randomUUID } from "node:crypto";
import { type Db, exec, one, rows } from "./db";
import type { ReportBuilder } from "./report";
import { demoTag } from "./tags";

/** Least-privileged tenant role that opens the Employee Home (self-service only); see ROLE_TEMPLATES "employee". */
export const SELF_SERVICE_ROLE = "employee";
/** Role of the company's creator (the platform account named as owner); granted by createPlatformTenant as well. */
export const OWNER_ROLE = "owner";

/** Template given to the `admin@` mailbox: the broadest template that is not the owner role (every permission except payroll and tenant management). */
export const ADMIN_MAILBOX_ROLE = "hr-manager";

/**
 * Tenant role for an existing user who has no membership yet (owner-confirmed rule): the owner e-mail gets the owner role,
 * `admin@` gets the admin template, every other user the least-privileged self-service template. Never a platform role.
 */
export function roleForUser(email: string, ownerEmail: string | undefined): { code: string; reason: string } {
  const lower = email.toLowerCase();
  if (ownerEmail && lower === ownerEmail.toLowerCase()) return { code: OWNER_ROLE, reason: "company creator" };
  if (lower.split("@")[0] === "admin") return { code: ADMIN_MAILBOX_ROLE, reason: "admin mailbox: admin template" };
  return { code: SELF_SERVICE_ROLE, reason: "least privilege: self-service" };
}
export type RoleAssignment = { email: string; role: string; reason: string; created: boolean };

export type ExistingUser = { userId: string; name: string; email: string; membershipId: string | null; membershipEmployeeId: string | null; employeeId: string | null };
export type EmployeeTemplate = {
  department: string; designation: string; level: number; location: string; legalEntityId: string; currency: string; basicMinor: number; joining: string;
  managerId: string | null; grade: string;
};
export type ExistingUserOutcome = { employees: number; linked: number; memberships: number; needMembership: string[]; ids: string[]; roles: RoleAssignment[] };

/** "Asha Rao" -> first "Asha", last "Rao"; a single word is used for both (the employee table requires a last name). */
export function splitName(full: string, email: string): { first: string; last: string } {
  const parts = (full.trim() || email.split("@")[0]!).split(/\s+/).filter(Boolean);
  return { first: parts[0]!, last: parts.length > 1 ? parts.slice(1).join(" ") : parts[0]! };
}

/**
 * Real users that should be employees: users with a membership in the tenant, plus (when a domain is given) users whose e-mail is on it.
 * Oldest account first so the platform superadmin gets the first employee code. Never invents users.
 */
export async function findExistingUsers(db: Db, tenantId: string, domain: string | undefined, ownerEmail?: string): Promise<ExistingUser[]> {
  return rows<ExistingUser>(db, `select u.id "userId", u.name, lower(u.email) email, m.id "membershipId", m.employee_id "membershipEmployeeId", e.id "employeeId"
      from "user" u
      left join memberships m on m.user_id = u.id and m.tenant_id = $1::uuid
      left join employees e on e.tenant_id = $1::uuid and lower(e.work_email) = lower(u.email)
     where coalesce(u.status, 'active') = 'active' and (m.id is not null or ($2::text is not null and lower(u.email) like '%@' || $2::text))
     order by (lower(u.email) = $3::text) desc, u.created_at, u.email`, [tenantId, domain ?? null, ownerEmail?.toLowerCase() ?? null]);
}

/**
 * Gives each existing user an employee record (codes from `nextCode`, the sequence the generated employees continue), links it to the
 * user's membership (memberships.employee_id), and, only with `linkMemberships`, creates the missing self-service membership.
 * Idempotent: users that already have an employee (by work e-mail) are only linked. Roles and passwords are never touched.
 */
export async function seedExistingUsers(db: Db, tenantId: string, domain: string | undefined, linkMemberships: boolean, template: EmployeeTemplate,
  nextCode: (offset: number) => string, startOffset: number, batchId: string, report: ReportBuilder, ownerEmail?: string): Promise<ExistingUserOutcome> {
  const users = await findExistingUsers(db, tenantId, domain, ownerEmail);
  const out: ExistingUserOutcome = { employees: 0, linked: 0, memberships: 0, needMembership: [], ids: [], roles: [] };
  let offset = startOffset;
  // The first existing user is the top of the reporting line; later ones report to them.
  let managerId = template.managerId;
  for (const user of users) {
    let employeeId = user.employeeId ?? user.membershipEmployeeId;
    if (!employeeId) {
      const { first, last } = splitName(user.name, user.email);
      const code = nextCode(offset); offset += 1;
      employeeId = randomUUID();
      const person = await one<{ id: string }>(db, `insert into people (tenant_id, attributes) values ($1, $2::jsonb) returning id`,
        [tenantId, JSON.stringify({ fullName: `${first} ${last}`, ...demoTag(batchId) })]);
      await exec(db, `insert into employees (id, tenant_id, person_id, employee_code, first_name, last_name, work_email, designation, designation_level, department, location,
          category, manager_employee_id, joining_date, status, basic_salary_minor, currency, metadata, legal_entity_id, base_currency, payroll_currency)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'regular', $12, $13::date, 'active', $14, $15::text, $16::jsonb, $17, $15::text, $15::text)`,
        [employeeId, tenantId, person!.id, code, first, last, user.email, template.designation, template.level, template.department, template.location, managerId,
          template.joining, template.basicMinor, template.currency, JSON.stringify({ ...demoTag(batchId), grade: template.grade, fullName: `${first} ${last}`, firstName: first, lastName: last, existingUser: true }),
          template.legalEntityId]);
      out.employees += 1; out.ids.push(employeeId);
      managerId ??= employeeId;
    }
    let membershipId = user.membershipId;
    if (!membershipId && linkMemberships) {
      const choice = roleForUser(user.email, ownerEmail);
      const role = await one<{ id: string }>(db, `select id from roles where tenant_id = $1 and code = $2`, [tenantId, choice.code])
        ?? await one<{ id: string }>(db, `select id from roles where tenant_id = $1 and code = $2`, [tenantId, SELF_SERVICE_ROLE]);
      if (role) {
        membershipId = randomUUID();
        await exec(db, `insert into memberships (id, tenant_id, user_id, role, status) values ($1, $2, $3, $4, 'active')`, [membershipId, tenantId, user.userId, choice.code]);
        await exec(db, `insert into membership_roles (tenant_id, membership_id, role_id) values ($1, $2, $3)`, [tenantId, membershipId, role.id]);
        out.memberships += 1;
        out.roles.push({ email: user.email, role: choice.code, reason: choice.reason, created: true });
      } else report.warnings.push(`No "${choice.code}" or "${SELF_SERVICE_ROLE}" role in the company: no membership created for ${user.email}.`);
    } else if (membershipId) {
      const current = await one<{ role: string }>(db, `select role from memberships where id = $1`, [membershipId]);
      out.roles.push({ email: user.email, role: current?.role ?? "", reason: "existing membership kept", created: false });
    }
    if (!membershipId) { out.needMembership.push(user.email); continue; }
    if (!user.membershipEmployeeId) { out.linked += await exec(db, `update memberships set employee_id = $3, updated_at = now() where tenant_id = $1 and id = $2 and employee_id is null`, [tenantId, membershipId, employeeId]); }
  }
  if (out.needMembership.length) report.warnings.push(`${out.needMembership.length} existing user(s) have an employee record but no membership in this company (re-run with --link-existing-users to create memberships): ${out.needMembership.join(", ")}`);
  if (out.memberships) report.warnings.push(`${out.memberships} membership(s) created: ${out.roles.filter((r) => r.created).map((r) => `${r.email}=${r.role} (${r.reason})`).join("; ")}.`);
  return out;
}
