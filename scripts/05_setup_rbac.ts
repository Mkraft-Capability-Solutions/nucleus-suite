/**
 * Step 5: roles and RBAC for the three domain companies.
 *  - Adds HR Admin, Recruiter, Finance Approver and Auditor roles (explicit permission patterns) next to
 *    the platform templates (owner, hr-manager, manager, payroll-admin, employee).
 *  - Provisions the nine resources per company through the platform service, each with mapped roles.
 *  - Sets the demo password (NUCLEUS_DEMO_PASSWORD, env only) for those 27 accounts only.
 *  - Verifies permission boundaries over HTTP (NUCLEUS_BASE_URL): allowed calls succeed, forbidden calls get 403.
 *
 *   NUCLEUS_DEMO_PASSWORD=… npx tsx --conditions=react-server scripts/05_setup_rbac.ts
 * Output: logs/05_setup_rbac.log (no secrets are written)
 */
import { config } from "dotenv";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
import { appendFileSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";
import { hashPassword } from "better-auth/crypto";
import { COMPANIES, CUSTOM_ROLES, type RoleCode } from "./nucleus/companies";
import type { PlatformAdmin } from "../src/server/platform-admin/access";
import { scriptPrincipal } from "../src/server/platform-control/policy";

const LOG = "logs/05_setup_rbac.log";
const BASE = process.env.NUCLEUS_BASE_URL ?? "http://localhost:9000";
const log = (line: string) => { console.info(line); appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`); };

/** [role, method, path, expected status class] — the boundary checks per company. */
const CHECKS: Array<[RoleCode, string, string, "allow" | "deny"]> = [
  ["hr-admin", "GET", "/api/v1/people", "allow"],
  ["hr-admin", "GET", "/api/v1/roles", "allow"],
  ["payroll-admin", "GET", "/api/v1/payroll-overview", "allow"],
  ["employee", "GET", "/api/v1/payroll-runs", "deny"],
  ["employee", "GET", "/api/v1/roles", "deny"],
  ["employee", "GET", "/api/v1/audit/events", "deny"],
  ["recruiter", "GET", "/api/v1/payroll-runs", "deny"],
  ["payroll-admin", "GET", "/api/v1/payroll-runs", "allow"],
  ["finance-approver", "GET", "/api/v1/payroll-runs", "allow"],
  ["manager", "GET", "/api/v1/payroll-runs", "deny"],
  ["auditor", "GET", "/api/v1/audit/events", "allow"],
  ["auditor", "POST", "/api/v1/roles", "deny"],
  ["finance-approver", "GET", "/api/v1/payroll-overview", "allow"],
  ["finance-approver", "POST", "/api/v1/roles", "deny"],
  ["manager", "GET", "/api/v1/roles", "deny"],
];

async function signIn(email: string, password: string): Promise<string | null> {
  const response = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json", Origin: BASE }, body: JSON.stringify({ email, password }) });
  if (!response.ok) return null;
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

async function main() {
  mkdirSync("logs", { recursive: true });
  const password = process.env.NUCLEUS_DEMO_PASSWORD;
  if (!password || password.length < 8) throw new Error("Set NUCLEUS_DEMO_PASSWORD (8+ characters).");
  const { createPlatformTenantUser } = await import("../src/server/platform-admin/service");
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 });
  let failures = 0;
  try {
    const actor = (await pool.query<{ id: string; email: string; name: string }>(`select id, email, name from "user" where lower(email) = $1`, [(process.env.PLATFORM_ACTOR_EMAIL ?? "superadmin@nucleus.com").toLowerCase()])).rows[0]!;
    // Setup scripts act as the owner-role 'script' actor (ADR NEW_0018, migration 0057), not as a signed-in principal.
    const admin: PlatformAdmin = scriptPrincipal("setup-rbac", actor);
    const hash = await hashPassword(password);
    for (const company of COMPANIES) {
      const tenantId = (await pool.query<{ id: string }>(`select id from tenants where slug = $1`, [company.slug])).rows[0]?.id;
      if (!tenantId) throw new Error(`Run step 4 first: ${company.slug} is missing.`);
      // Custom roles (idempotent: by code).
      for (const role of CUSTOM_ROLES) {
        const existing = (await pool.query<{ id: string }>(`select id from roles where tenant_id = $1 and code = $2`, [tenantId, role.code])).rows[0];
        const roleId = existing?.id ?? randomUUID();
        const client = await pool.connect();
        try {
          await client.query("begin");
          if (!existing) await client.query(`insert into roles (id, tenant_id, code, name, system_managed, status) values ($1, $2, $3, $4, false, 'active')`, [roleId, tenantId, role.code, role.name]);
          await client.query(`insert into role_permissions (tenant_id, role_id, permission_id)
              select $1, $2, id from permissions where status = 'active' and permission_key like any($3::text[]) and not (permission_key like any($4::text[]))
              on conflict do nothing`, [tenantId, roleId, role.include, role.exclude.length ? role.exclude : ["__none__"]]);
          await client.query(`insert into audit_events (tenant_id, actor_user_id, action, entity_type, entity_id, reason, after)
              values ($1, $2, 'access.role_create', 'role', $3, 'Domain demo RBAC setup', $4::jsonb)`, [tenantId, actor.id, roleId, JSON.stringify({ code: role.code, include: role.include, exclude: role.exclude })]);
          await client.query("commit");
        } catch (error) { await client.query("rollback"); throw error; } finally { client.release(); }
        const count = (await pool.query<{ n: number }>(`select count(*)::int n from role_permissions where tenant_id = $1 and role_id = $2`, [tenantId, roleId])).rows[0]!.n;
        log(`${company.key} role ${role.code}: ${existing ? "exists" : "created"}, ${count} permissions`);
      }
      // Owner (HR admin) also gets the hr-admin role; everyone else is provisioned with their roles.
      for (const person of company.people) {
        const roleCodes = person.roles.filter((role) => role !== "owner");
        const member = (await pool.query<{ id: string }>(`select m.id from memberships m join "user" u on u.id = m.user_id where m.tenant_id = $1 and lower(u.email) = $2`, [tenantId, person.email])).rows[0];
        if (!member) {
          await createPlatformTenantUser(admin, tenantId, { name: `${person.first} ${person.last}`, email: person.email, roleCodes });
          log(`${company.key} user ${person.email}: provisioned as ${roleCodes.join(", ")}`);
        } else {
          await pool.query(`insert into membership_roles (tenant_id, membership_id, role_id) select $1, $2, r.id from roles r where r.tenant_id = $1 and r.code = any($3::text[]) on conflict do nothing`, [tenantId, member.id, roleCodes]);
          log(`${company.key} user ${person.email}: exists, roles ensured (${roleCodes.join(", ")})`);
        }
        await pool.query(`update account a set password = $1, updated_at = now() from "user" u where u.id = a.user_id and a.provider_id = 'credential' and lower(u.email) = $2`, [hash, person.email]);
      }
      // Boundary checks over HTTP.
      for (const [role, method, path, expected] of CHECKS) {
        const person = company.people.find((p) => p.roles.includes(role))!;
        const cookie = await signIn(person.email, password);
        if (!cookie) { failures++; log(`${company.key} RBAC ${role} sign-in FAILED`); continue; }
        const response = await fetch(`${BASE}${path}`, { method, headers: { cookie, Origin: BASE, "Content-Type": "application/json", "Idempotency-Key": randomUUID() }, body: method === "GET" ? undefined : JSON.stringify({ code: "rbac-probe", name: "RBAC probe" }) });
        const ok = expected === "allow" ? response.status < 300 : response.status === 403;
        if (!ok) failures++;
        log(`${company.key} RBAC ${ok ? "PASS" : "FAIL"} ${role} ${method} ${path} → ${response.status} (expected ${expected})`);
      }
    }
  } finally {
    await pool.end();
  }
  log(`RBAC checks complete: ${failures} failure(s)`);
  if (failures) process.exitCode = 1;
}

main().catch((error: unknown) => { log(`FAILED: ${(error as Error).message}`); process.exitCode = 1; });
