/**
 * Workforce step: redistributes the company's existing employees over legal entities, locations, org units, designations and worker
 * classes in the proportions of 11_employee_archetypes and 09_sanctioned_manpower, and rebuilds the reporting lines as a tree.
 *
 * Employee ids, codes, e-mails, names, joining dates, salaries and membership links are never touched. Exits, attendance, leave and payroll
 * stay attached (they reference employee ids). Only the organisation columns are rewritten, and only when a value differs, so a second
 * run with the same sheet writes 0 rows. Dashboards are marked dirty when something changed.
 *
 * Deterministic: a pure function of (sheet, seed, employee codes, salaries, status, membership links).
 */
import type { PoolClient } from "pg";
import { rngFor } from "../demo/volume/core";
import { bump, tx, type Env } from "./db";
import type { Refs } from "./load-master";
import type { MasterData } from "./sheet-reader";
import type { Row } from "./sheet-schema";

const s = (v: unknown): string => String(v ?? "");
/** Grade-rank points per application designation level (levels run 1..6). */
const RANK_PER_LEVEL = 20;
const MAX_LEVEL = 6;
/** Share of the most senior slots that leavers never take (a managing director does not appear in the exit list). */
const LEAVER_SENIOR_PROTECT = 0.2;
/** worker class prefix -> employees.category allowed value */
const CATEGORY_OF_CLASS: Readonly<Record<string, string>> = { PERM: "regular", FTC: "regular", TRN: "trainee", APP: "trainee", CONT: "contract", INT: "trainee", CONS: "contract", GIG: "contract", "3PE": "third-party-employee", "3PH": "third-party-helper" };
const OT_OF_RULE: Readonly<Record<string, string>> = { all: "ALL_DAYS", none: "NONE", restdayholidayonly: "REST_DAY_HOLIDAY_ONLY" };

type Emp = { id: string; code: string; salary: number; active: boolean; linked: number };
type Slot = { arch: Row; rank: number };
export type WorkforceResult = { employees: number; archetypeOwner: Map<string, string>; byLocation: Record<string, number> };

/** Largest-remainder apportionment of `total` over weights (each archetype first gets one when total allows). */
export function apportion(weights: number[], total: number): number[] {
  const k = weights.length;
  const base = total >= k ? weights.map(() => 1) : weights.map(() => 0);
  const rest = total - base.reduce((a, b) => a + b, 0);
  const sum = weights.reduce((a, b) => a + b, 0) || 1;
  const exact = weights.map((w) => (w / sum) * rest);
  const floor = exact.map(Math.floor);
  let left = rest - floor.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, frac: e - Math.floor(e) })).sort((a, b) => b.frac - a.frac || a.i - b.i);
  for (const o of order) { if (left <= 0) break; floor[o.i]! += 1; left -= 1; }
  return base.map((b, i) => b + floor[i]!);
}

export async function loadWorkforce(env: Env, data: MasterData, refs: Refs): Promise<WorkforceResult> {
  const t = data.tabs;
  const archetypes = t["11_employee_archetypes"]!;
  const designations = new Map(t["04_designations"]!.map((d) => [s(d.code), d]));
  const classes = new Map(t["05_worker_classes"]!.map((c) => [s(c.code), c]));
  const units = new Map(t["03_org_units"]!.map((u) => [s(u.code), u]));
  const sanctioned = t["09_sanctioned_manpower"]!;
  const rank = (a: Row) => Number(a.grade_rank ?? designations.get(s(a.designation))?.grade_rank ?? 0);

  return tx(env, async (db) => {
    const emps = await employees(db, env, (t["20_demo_logins"] ?? []).map((r) => s(r.email).toLowerCase()));
    if (!emps.length) return { employees: 0, archetypeOwner: new Map(), byLocation: {} };
    // 1. slots per archetype: weight = sanctioned strength of the archetype's (unit, designation, location), else 1.
    const sorted = [...archetypes].sort((a, b) => rank(b) - rank(a) || s(a.code).localeCompare(s(b.code)));
    const weights = sorted.map((a) => 1 + sanctioned.filter((m) => m.org_unit === a.org_unit && m.designation === a.designation && m.location === a.location).reduce((n, m) => n + Number(m.sanctioned), 0) / 4);
    const counts = apportion(weights, emps.length);
    const slots: Slot[] = sorted.flatMap((arch, i) => Array.from({ length: counts[i]! }, () => ({ arch, rank: rank(arch) })));
    // 2. leavers take pseudo-random non-senior slots; everyone else takes the rest by seniority (salary).
    const leavers = emps.filter((e) => !e.active);
    const protectedCount = Math.ceil(slots.length * LEAVER_SENIOR_PROTECT);
    const pool = slots.map((_, i) => i).slice(protectedCount);
    const rng = rngFor("workforce:leavers");
    const taken = new Set<number>();
    for (const e of leavers.sort((a, b) => a.code.localeCompare(b.code))) {
      const candidates = pool.filter((i) => !taken.has(i));
      const pick = candidates[Math.floor(rng() * candidates.length)]!;
      taken.add(pick);
      (e as Emp & { slot?: number }).slot = pick;
    }
    const actives = emps.filter((e) => e.active).sort((a, b) => b.linked - a.linked || b.salary - a.salary || a.code.localeCompare(b.code));
    const free = slots.map((_, i) => i).filter((i) => !taken.has(i));
    actives.forEach((e, i) => { (e as Emp & { slot?: number }).slot = free[i]!; });
    const assigned = emps.map((e) => ({ e, slot: (e as Emp & { slot: number }).slot })).sort((a, b) => a.slot - b.slot);
    // 3. reporting tree: a manager is an active employee earlier in seniority order, preferring the same unit, then ancestors, then anywhere.
    const unitOf = (i: number) => s(assigned[i]!.e && slots[assigned[i]!.slot]!.arch.org_unit);
    const parentOf = (u: string) => s(units.get(u)?.parent);
    const manager = new Map<string, string | null>();
    assigned.forEach((a, i) => {
      if (i === 0) { manager.set(a.e.id, null); return; }
      const r = rngFor(`workforce:manager:${a.e.code}`);
      let unit = unitOf(i);
      let choice: number | undefined;
      while (unit && choice === undefined) {
        const above = assigned.slice(0, i).map((x, idx) => idx).filter((idx) => assigned[idx]!.e.active && unitOf(idx) === unit);
        if (above.length) choice = above[Math.max(0, above.length - 1 - Math.floor(r() * Math.min(3, above.length)))];
        unit = parentOf(unit);
      }
      if (choice === undefined) {
        const any = assigned.slice(0, i).map((x, idx) => idx).filter((idx) => assigned[idx]!.e.active);
        choice = any[Math.floor(r() * Math.min(10, any.length))];
      }
      manager.set(a.e.id, assigned[choice!]!.e.id);
    });
    // 4. write.
    const cols: Record<string, unknown[]> = { id: [], dept: [], loc: [], le: [], desig: [], level: [], cat: [], wc: [], rest: [], ot: [], trainee: [], ttype: [], mgr: [], cc: [], meta: [] };
    const byLocation: Record<string, number> = {};
    const archetypeOwner = new Map<string, string>();
    for (const { e, slot } of assigned) {
      const a = slots[slot]!.arch;
      const d = designations.get(s(a.designation))!;
      const c = classes.get(s(a.worker_class))!;
      const prefix = s(a.worker_class).replace(/^WC-/, "");
      if (!archetypeOwner.has(s(a.code))) archetypeOwner.set(s(a.code), e.id);
      byLocation[s(a.location)] = (byLocation[s(a.location)] ?? 0) + 1;
      cols.id!.push(e.id); cols.dept!.push(s(a.org_unit)); cols.loc!.push(s(a.location)); cols.le!.push(refs.entity.get(s(a.entity)));
      cols.desig!.push(s(d.title)); cols.level!.push(Math.min(MAX_LEVEL, Math.max(1, Math.ceil(rank(a) / RANK_PER_LEVEL))));
      cols.cat!.push(CATEGORY_OF_CLASS[prefix] ?? "regular"); cols.wc!.push(s(a.worker_class)); cols.rest!.push(c.has_rest_days === "Y");
      cols.ot!.push(OT_OF_RULE[s(c.overtime_eligibility).toLowerCase()] ?? "NONE"); cols.trainee!.push(["TRN", "APP", "INT"].includes(prefix)); cols.ttype!.push(a.trainee_type ?? null);
      cols.mgr!.push(manager.get(e.id) ?? null); cols.cc!.push(refs.costCentre.get(s(a.org_unit)) ?? null);
      cols.meta!.push(JSON.stringify({ archetype: a.code, orgUnit: a.org_unit, shift: a.default_shift, leaveScheme: a.leave_scheme, grade: refs.bandOf.get(s(a.designation)), Band: refs.bandOf.get(s(a.designation)) }));
    }
    const upd = await db.query(`
      update employees e set department = v.dept, location = v.loc, legal_entity_id = v.le::uuid, designation = v.desig, designation_level = v.level, category = v.cat, worker_category = v.wc,
        has_rest_days = v.rest, ot_eligibility = v.ot, is_trainee = v.trainee, trainee_type = v.ttype, manager_employee_id = v.mgr::uuid, cost_center = v.cc,
        metadata = coalesce(e.metadata, '{}'::jsonb) || v.meta::jsonb, updated_at = now()
      from unnest($2::uuid[], $3::text[], $4::text[], $5::text[], $6::text[], $7::int[], $8::text[], $9::text[], $10::bool[], $11::text[], $12::bool[], $13::text[], $14::text[], $15::text[], $16::text[])
        as v(id, dept, loc, le, desig, level, cat, wc, rest, ot, trainee, ttype, mgr, cc, meta)
      where e.id = v.id and e.tenant_id = $1::uuid and (
        e.department is distinct from v.dept or e.location is distinct from v.loc or e.legal_entity_id is distinct from v.le::uuid or e.designation is distinct from v.desig
        or e.designation_level is distinct from v.level or e.category is distinct from v.cat or e.worker_category is distinct from v.wc or e.has_rest_days is distinct from v.rest
        or e.ot_eligibility is distinct from v.ot or e.is_trainee is distinct from v.trainee or e.trainee_type is distinct from v.ttype or e.manager_employee_id is distinct from v.mgr::uuid
        or e.cost_center is distinct from v.cc or (coalesce(e.metadata, '{}'::jsonb) || v.meta::jsonb) is distinct from e.metadata)`,
      [env.tenantId, cols.id, cols.dept, cols.loc, cols.le, cols.desig, cols.level, cols.cat, cols.wc, cols.rest, cols.ot, cols.trainee, cols.ttype, cols.mgr, cols.cc, cols.meta]);
    bump(env, "employees", "updated", upd.rowCount ?? 0);
    await dependents(db, env);
    const changed = Object.values(env.counts).some((c) => c.inserted + c.updated > 0);
    if (changed && env.apply) await db.query(`insert into dash_dirty (tenant_id, dashboard, dirty_at) select $1::uuid, d, now() from unnest(array['people-command-centre','hr-operations-console','manager-cockpit','employee-home']) d on conflict (tenant_id, dashboard) do update set dirty_at = excluded.dirty_at`, [env.tenantId]);
    return { employees: emps.length, archetypeOwner, byLocation };
  });
}

/** `ownEmails`: the sheet's own demo logins; their links are made by this seed, so they must not steer the distribution (a re-run would reshuffle). */
async function employees(db: PoolClient, env: Env, ownEmails: string[]): Promise<Emp[]> {
  const rows = (await db.query<{ id: string; code: string; salary: string | null; status: string | null; linked: number }>(
    `select e.id::text, e.employee_code code, e.basic_salary_minor::text salary, e.status,
       coalesce((select max(case when m.role = 'owner' then 2 else 1 end) from memberships m where m.tenant_id = e.tenant_id and m.employee_id = e.id and m.status = 'active'
         and not exists (select 1 from "user" u where u.id = m.user_id and lower(u.email) = any($2::text[]))), 0) linked
     from employees e where e.tenant_id = $1::uuid order by e.employee_code`, [env.tenantId, ownEmails])).rows;
  return rows.map((r) => ({ id: r.id, code: r.code, salary: Number(r.salary ?? 0), active: !["separated", "exited", "relieved", "archived", "inactive"].includes(String(r.status ?? "active").toLowerCase()), linked: r.linked }));
}

/** Keeps the tables that mirror the employee's organisation in step: employments, assignments, positions, entity assignments. */
async function dependents(db: PoolClient, env: Env): Promise<void> {
  const e1 = await db.query(`update employments m set legal_entity_id = e.legal_entity_id, worker_category_id = w.id, updated_at = now()
      from employees e join worker_categories w on w.tenant_id = e.tenant_id and w.attributes->>'code' = e.worker_category
     where m.tenant_id = $1::uuid and m.employee_id = e.id and e.tenant_id = m.tenant_id and (m.legal_entity_id is distinct from e.legal_entity_id or m.worker_category_id is distinct from w.id)`, [env.tenantId]);
  bump(env, "employments", "updated", e1.rowCount ?? 0);
  const e2 = await db.query(`update employee_assignments a set department_id = d.id, location_id = l.id, grade_id = g.id, manager_employee_id = e.manager_employee_id, updated_at = now()
      from employments m join employees e on e.id = m.employee_id and e.tenant_id = m.tenant_id
      join departments d on d.tenant_id = e.tenant_id and d.attributes->>'code' = e.department
      join locations l on l.tenant_id = e.tenant_id and l.attributes->>'code' = e.location
      join grades g on g.tenant_id = e.tenant_id and g.attributes->>'code' = 'BAND-' || (e.metadata->>'Band')
     where a.tenant_id = $1::uuid and a.employment_id = m.id and m.tenant_id = a.tenant_id
       and (a.department_id is distinct from d.id or a.location_id is distinct from l.id or a.grade_id is distinct from g.id or a.manager_employee_id is distinct from e.manager_employee_id)`, [env.tenantId]);
  bump(env, "employee_assignments", "updated", e2.rowCount ?? 0);
  const e3 = await db.query(`update positions p set department_id = a.department_id, location_id = a.location_id, grade_id = a.grade_id, updated_at = now()
      from employee_assignments a where a.tenant_id = $1::uuid and p.tenant_id = a.tenant_id and p.id = a.position_id
       and (p.department_id is distinct from a.department_id or p.location_id is distinct from a.location_id or p.grade_id is distinct from a.grade_id)`, [env.tenantId]);
  bump(env, "positions", "updated", e3.rowCount ?? 0);
  const e4 = await db.query(`update employee_entity_assignments x set legal_entity_id = e.legal_entity_id, updated_at = now() from employees e
     where x.tenant_id = $1::uuid and x.employee_id = e.id and e.tenant_id = x.tenant_id and x.assignment_kind = 'primary' and e.legal_entity_id is not null and x.legal_entity_id is distinct from e.legal_entity_id`, [env.tenantId]);
  bump(env, "employee_entity_assignments", "updated", e4.rowCount ?? 0);
}
