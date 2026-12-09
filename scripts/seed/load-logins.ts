/**
 * Demo-logins step: creates or updates the users of 20_demo_logins for the company, their membership and role.
 * Passwords are never in the sheet: on --apply a user that has no credential yet gets N_DEFAULT_PASSWORD (better-auth hash, as in
 * scripts/admin/set-passwords.ts), sessions revoked and a security event written. Existing credentials are left alone so a re-run writes
 * 0 rows; rotate with `npm run auth:set-passwords -- --bulk --apply`. Platform users (superadmin) are never touched; operator accounts are not application users.
 */
import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { hashPassword } from "better-auth/crypto";
import { bump, tx, type Env } from "./db";
import type { MasterData } from "./sheet-reader";

const PASSWORD_MIN_LENGTH = 12;
const PROTECTED_LOCAL_PARTS = new Set(["superadmin"]);
const s = (v: unknown): string => String(v ?? "");
const userIdOf = (email: string): string => { const h = createHash("md5").update(`seed-user:${email}`).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };

export async function loadLogins(env: Env, data: MasterData, apply: boolean): Promise<void> {
  const rows = data.tabs["20_demo_logins"] ?? [];
  if (!rows.length) return;
  const password = process.env.N_DEFAULT_PASSWORD;
  if (apply && (!password || password.length < PASSWORD_MIN_LENGTH)) throw new Error(`N_DEFAULT_PASSWORD must be set (at least ${PASSWORD_MIN_LENGTH} characters) in .env.local to create demo logins.`);
  const hash = apply && password ? await hashPassword(password) : "";
  await tx(env, async (db) => {
    for (const r of rows) {
      const email = s(r.email).toLowerCase();
      if (PROTECTED_LOCAL_PARTS.has(email.split("@")[0]!)) continue;
      const existing = (await db.query<{ id: string; name: string }>(`select id, name from "user" where lower(email) = $1`, [email])).rows[0];
      const userId = existing?.id ?? userIdOf(email);
      if (!existing) {
        const i = await db.query(`insert into "user" (id, name, email, email_verified, status) values ($1, $2, $3, true, 'active') on conflict do nothing`, [userId, s(r.display_name), email]);
        bump(env, "user", "inserted", i.rowCount ?? 0);
      }
      // An account that already exists is left exactly as it is: name, credential, sessions. Only a missing membership / role grant is added.
      const hasCredential = (await db.query(`select 1 from account where user_id = $1 and provider_id = 'credential'`, [userId])).rowCount;
      if (!hasCredential && apply) {
        await db.query(`insert into account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3) on conflict (provider_id, account_id) do update set password = excluded.password, updated_at = now()`, [randomUUID(), userId, hash]);
        await db.query(`delete from session where user_id = $1`, [userId]);
        await db.query(`insert into auth_security_events (target_user_id, event_type, metadata) values ($1, 'admin_password_set', $2::jsonb)`, [userId, JSON.stringify({ delivery: "seed-sheet-demo-login", sessionsRevoked: true })]);
        bump(env, "account", "inserted", 1);
      } else if (!hasCredential) bump(env, "account", "inserted", 1);
      const role = s(r.role_code);
      const m = (await db.query<{ id: string; role: string; employee_id: string | null }>(`select id::text, role, employee_id::text from memberships where tenant_id = $1::uuid and user_id = $2`, [env.tenantId, userId])).rows[0];
      const linked = r.linked_employee ? null : await chooseEmployee(db, env, role, s(r.designation_hint), email, m?.employee_id ?? null);
      let membershipId = m?.id;
      if (!m) {
        membershipId = randomUUID();
        const i = await db.query(`insert into memberships (id, tenant_id, user_id, role, status, employee_id) values ($1::uuid, $2::uuid, $3, $4, 'active', $5::uuid)`, [membershipId, env.tenantId, userId, role, linked]);
        bump(env, "memberships", "inserted", i.rowCount ?? 0);
      } else if (m.role !== role || (linked && m.employee_id !== linked)) {
        const u = await db.query(`update memberships set role = $2, employee_id = coalesce($3::uuid, employee_id), updated_at = now() where id = $1::uuid`, [m.id, role, linked]);
        bump(env, "memberships", "updated", u.rowCount ?? 0);
      }
      const g = await db.query(`insert into membership_roles (tenant_id, membership_id, role_id) select $1::uuid, $2::uuid, r.id from roles r where r.tenant_id = $1::uuid and r.code = $3
          and not exists (select 1 from membership_roles x where x.tenant_id = r.tenant_id and x.membership_id = $2::uuid and x.role_id = r.id and x.revoked_at is null) on conflict do nothing`, [env.tenantId, membershipId, role]);
      bump(env, "membership_roles", "inserted", g.rowCount ?? 0);
    }
    // Link the demo accounts that mirror an archetype to the employee of that archetype (done by the workforce step via metadata.archetype).
    const l = await db.query(`update memberships m set employee_id = e.id, updated_at = now() from "user" u, jsonb_to_recordset($2::jsonb) x(email text, arch text), employees e
        where m.tenant_id = $1::uuid and u.id = m.user_id and lower(u.email) = lower(x.email) and e.tenant_id = m.tenant_id and e.metadata->>'archetype' = x.arch and m.employee_id is distinct from e.id`,
      [env.tenantId, JSON.stringify(rows.filter((r) => r.linked_employee).map((r) => ({ email: s(r.email), arch: s(r.linked_employee) })))]);
    bump(env, "memberships", "updated", l.rowCount ?? 0);
    // A demo account linked to an employee is shown as that person (not the sheet's "Role (mailbox) - Company" label). Only an
    // account that still carries a seeded label (this sheet's, or an earlier "Role (mailbox) - Company" one) is renamed, so a name
    // changed in the product is never overwritten.
    const n = await db.query(`update "user" u set name = trim(concat_ws(' ', e.first_name, e.last_name)), updated_at = now()
        from memberships m, employees e, jsonb_to_recordset($2::jsonb) x(email text, label text)
        where m.tenant_id = $1::uuid and m.user_id = u.id and e.tenant_id = m.tenant_id and e.id = m.employee_id and lower(u.email) = lower(x.email)
          and (u.name = x.label or u.name like '%(' || split_part(lower(u.email), '@', 1) || ') - %')
          and trim(concat_ws(' ', e.first_name, e.last_name)) <> '' and u.name is distinct from trim(concat_ws(' ', e.first_name, e.last_name))`,
      [env.tenantId, JSON.stringify(rows.map((r) => ({ email: s(r.email), label: s(r.display_name) })))]);
    bump(env, "user", "updated", n.rowCount ?? 0);
  });
}

/** Keeps the current link while the employee is active (a manager must still have a team); otherwise picks an active, unlinked employee with a fitting designation (a manager must have a team). */
async function chooseEmployee(db: PoolClient, env: Env, role: string, hint: string, email: string, current: string | null): Promise<string | null> {
  const titles = hint ? hint.split("|").map((x) => x.trim().toLowerCase()).filter(Boolean) : [];
  const wantsTeam = role === "manager";
  const rows = (await db.query<{ id: string; title: string; reports: number; taken: boolean }>(`
    select e.id::text, lower(coalesce(e.designation, '')) title,
      (select count(*)::int from employees r where r.tenant_id = e.tenant_id and r.manager_employee_id = e.id and lower(coalesce(r.status, 'active')) not in ('separated', 'exited', 'relieved', 'archived', 'inactive')) reports,
      exists (select 1 from memberships m where m.tenant_id = e.tenant_id and m.employee_id = e.id and m.status = 'active' and not exists (select 1 from "user" u where u.id = m.user_id and lower(u.email) = $2)) taken
    from employees e where e.tenant_id = $1::uuid and lower(coalesce(e.status, 'active')) not in ('separated', 'exited', 'relieved', 'archived', 'inactive') order by e.employee_code`, [env.tenantId, email])).rows;
  const fits = (x: { title: string; reports: number }) => (!wantsTeam || x.reports > 0) && (!titles.length || titles.some((t) => x.title.includes(t)));
  const keep = rows.find((x) => x.id === current);
  // An existing link stays while the employee is active (and, for a manager, still has a team); the designation hint only picks a first link.
  if (keep && (!wantsTeam || keep.reports > 0)) return keep.id;
  const free = rows.filter((x) => !x.taken);
  const pool = free.filter(fits);
  const ranked = (pool.length ? pool : free.filter((x) => !wantsTeam || x.reports > 0)).sort((a, b) => (wantsTeam ? b.reports - a.reports : 0));
  return ranked[0]?.id ?? null;
}
