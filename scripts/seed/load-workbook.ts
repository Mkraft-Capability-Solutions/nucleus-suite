/**
 * Workbook company step (the Vindhya demo clients): loads the demo workbook rows exactly as given, never generated.
 *
 *  - employees: every row of 11_employee_archetypes becomes the employee with that code (name, gender, birth and joining dates, entity, location,
 *    org unit, designation, worker class, shift, manager, status), with its salary structure; person, employment and the manager tree included.
 *  - attendance: the raw punch events become punches and attendance days, computed by the application's own engine (reconcile.ts).
 *  - registers: leave ledger, shift roster, attendance exceptions, contractor vendors and their invoices.
 * Every statement is one batch (jsonb recordset), keyed by natural code or by an id derived from it, so a re-run writes 0 rows.
 */
import type { PoolClient } from "pg";
import { rowId, bump, tx, upsertMany, type Env, type Item } from "./db";
import { SOURCE_TAG, type Refs } from "./load-master";
import { computeDays } from "./reconcile";
import type { MasterData } from "./sheet-reader";
import type { Row } from "./sheet-schema";

const s = (v: unknown): string => String(v ?? "");
const MINOR = 100;
const RANK_PER_LEVEL = 20;
const MAX_LEVEL = 6;
const CATEGORY_OF_CLASS: Readonly<Record<string, string>> = { PERM: "regular", FTC: "regular", TRN: "trainee", APP: "trainee", CONT: "contract", INT: "trainee", CONS: "contract", GIG: "contract", "3PE": "third-party-employee", "3PH": "third-party-helper" };
const OT_OF_RULE: Readonly<Record<string, string>> = { all: "ALL_DAYS", none: "NONE", restdayholidayonly: "REST_DAY_HOLIDAY_ONLY" };
const PUNCH_SOURCE: Readonly<Record<string, string>> = { biometric: "biometric_device" };
const DAY_STATUS: Readonly<Record<string, string>> = { Present: "present", "Half day": "half_day", Absent: "absent" };

export type WorkbookResult = { employees: number; archetypeOwner: Map<string, string>; days: number };

export async function loadWorkbookCompany(env: Env, data: MasterData, refs: Refs): Promise<WorkbookResult> {
  return tx(env, async (db) => {
    const owner = await employees(db, env, data, refs);
    const days = await attendance(db, env, data, owner);
    await registers(db, env, data, refs, owner);
    await vendors(db, env, data, refs);
    return { employees: owner.size, archetypeOwner: owner, days };
  });
}

async function employees(db: PoolClient, env: Env, data: MasterData, refs: Refs): Promise<Map<string, string>> {
  const t = data.tabs;
  const designations = new Map(t["04_designations"]!.map((d) => [s(d.code), d]));
  const classes = new Map(t["05_worker_classes"]!.map((c) => [s(c.code), c]));
  const salary = new Map(t["12_salary_structures"]!.map((x) => [s(x.code), x]));
  const vendorName = new Map((t["34_vendors"] ?? []).map((v) => [s(v.code), s(v.name)]));
  const rows = t["11_employee_archetypes"]!;
  const existing = new Map((await db.query<{ code: string; id: string }>(`select employee_code code, id::text from employees where tenant_id = $1::uuid`, [env.tenantId])).rows.map((r) => [r.code, r.id]));
  const idOf = (code: string) => existing.get(code) ?? rowId(env, "employees", code);
  const owner = new Map(rows.map((r) => [s(r.code), idOf(s(r.code))]));
  const used = new Set<string>();
  const emailDomain = s((t["00_companies"]?.[0] as Row | undefined)?.domain);
  const records = rows.map((r) => {
    const code = s(r.code);
    const d = designations.get(s(r.designation))!;
    const c = classes.get(s(r.worker_class))!;
    const sal = salary.get(code);
    const prefix = s(r.worker_class).replace(/^WC-/, "");
    const [first, ...rest] = s(r.name).split(" ");
    const base = `${first}.${rest.join("")}`.toLowerCase().normalize("NFD").replace(/[^a-z0-9.]/g, "");
    const email = `${used.has(base) ? `${base}.${code.toLowerCase()}` : base}@${emailDomain}`;
    used.add(base);
    const rank = Number(r.grade_rank ?? d.grade_rank ?? 0);
    const basicInr = Number(sal?.basic ?? sal?.monthly_gross ?? 0);
    return {
      id: idOf(code), person_id: rowId(env, "people", code), employee_code: code, first_name: first, last_name: rest.join(" ") || first, work_email: email, designation: s(d.title),
      designation_level: Math.min(MAX_LEVEL, Math.max(1, Math.ceil(rank / RANK_PER_LEVEL))), department: s(r.org_unit), location: s(r.location), category: CATEGORY_OF_CLASS[prefix] ?? "regular",
      // A manager who belongs to the other legal entity of the workbook (a different company here) is not linked.
      manager: r.manager && owner.has(s(r.manager)) ? idOf(s(r.manager)) : null, joining_date: r.doj, date_of_birth: r.dob, status: /^active/i.test(s(r.status)) ? "active" : s(r.status).toLowerCase() || "active",
      basic_salary_minor: Math.round(basicInr * MINOR), legal_entity_id: refs.entity.get(s(r.entity))!, worker_category: s(r.worker_class), has_rest_days: s(r.rest_day_applicable || c.has_rest_days) === "Y",
      ot_eligibility: OT_OF_RULE[s(c.overtime_eligibility).toLowerCase()] ?? "NONE", is_trainee: ["TRN", "APP", "INT"].includes(prefix), trainee_type: r.trainee_type, uan: r.uan, bank_account_no: r.bank_last4,
      worker_category_id: refs.workerClass.get(s(r.worker_class))!,
      metadata: { archetype: code, orgUnit: r.org_unit, shift: r.default_shift, grade: s(d.band), Band: s(d.band), gender: r.gender, fullName: r.name, payrollGroup: r.payroll_group, vendor: r.vendor ? vendorName.get(s(r.vendor)) ?? s(r.vendor) : null,
        employmentCategory: r.employment_category, erpKey: r.erp_key, leaveScheme: r.leave_scheme, source: SOURCE_TAG, salary: sal ? { wageType: sal.wage_type, basic: sal.basic, da: sal.da, hra: sal.hra, conveyance: sal.conveyance, special: sal.special, monthlyGross: sal.monthly_gross } : null },
    };
  });
  const fresh = records.filter((r) => !existing.has(r.employee_code));
  const known = records.filter((r) => existing.has(r.employee_code));
  const cols = `id uuid, person_id uuid, employee_code text, first_name text, last_name text, work_email text, designation text, designation_level int, department text, location text, category text, manager uuid, joining_date date, date_of_birth date, status text, basic_salary_minor bigint, legal_entity_id uuid, worker_category text, has_rest_days boolean, ot_eligibility text, is_trainee boolean, trainee_type text, uan text, bank_account_no text, worker_category_id uuid, metadata jsonb`;
  if (fresh.length) {
    const p = await db.query(`insert into people (id, tenant_id, attributes) select j.person_id, $1::uuid, jsonb_build_object('fullName', j.metadata->>'fullName', 'source', $3::text) from jsonb_to_recordset($2::jsonb) j(person_id uuid, metadata jsonb) on conflict do nothing`, [env.tenantId, JSON.stringify(fresh), SOURCE_TAG]);
    bump(env, "people", "inserted", p.rowCount ?? 0);
    // Managers reference employees of the same statement; the foreign key is checked at the end of the statement.
    const i = await db.query(`insert into employees (id, tenant_id, person_id, employee_code, first_name, last_name, work_email, designation, designation_level, department, location, category, manager_employee_id, joining_date, date_of_birth, status, basic_salary_minor, currency,
        legal_entity_id, worker_category, has_rest_days, ot_eligibility, is_trainee, trainee_type, uan, bank_account_no, metadata)
      select j.id, $1::uuid, j.person_id, j.employee_code, j.first_name, j.last_name, j.work_email, j.designation, j.designation_level, j.department, j.location, j.category, j.manager, j.joining_date, j.date_of_birth, j.status, j.basic_salary_minor, 'INR',
        j.legal_entity_id, j.worker_category, j.has_rest_days, j.ot_eligibility, j.is_trainee, j.trainee_type, j.uan, j.bank_account_no, j.metadata from jsonb_to_recordset($2::jsonb) j(${cols}) on conflict do nothing`, [env.tenantId, JSON.stringify(fresh)]);
    bump(env, "employees", "inserted", i.rowCount ?? 0);
  }
  if (known.length) {
    const u = await db.query(`update employees e set first_name = j.first_name, last_name = j.last_name, designation = j.designation, designation_level = j.designation_level, department = j.department, location = j.location, category = j.category, manager_employee_id = j.manager,
        joining_date = j.joining_date, date_of_birth = j.date_of_birth, status = j.status, basic_salary_minor = j.basic_salary_minor, legal_entity_id = j.legal_entity_id, worker_category = j.worker_category, has_rest_days = j.has_rest_days, ot_eligibility = j.ot_eligibility,
        is_trainee = j.is_trainee, trainee_type = j.trainee_type, uan = j.uan, bank_account_no = j.bank_account_no, metadata = coalesce(e.metadata, '{}'::jsonb) || j.metadata, updated_at = now()
      from jsonb_to_recordset($2::jsonb) j(${cols}) where e.id = j.id and e.tenant_id = $1::uuid and (e.first_name is distinct from j.first_name or e.last_name is distinct from j.last_name or e.designation is distinct from j.designation or e.designation_level is distinct from j.designation_level
        or e.department is distinct from j.department or e.location is distinct from j.location or e.category is distinct from j.category or e.manager_employee_id is distinct from j.manager or e.joining_date is distinct from j.joining_date or e.date_of_birth is distinct from j.date_of_birth
        or e.status is distinct from j.status or e.basic_salary_minor is distinct from j.basic_salary_minor or e.legal_entity_id is distinct from j.legal_entity_id or e.worker_category is distinct from j.worker_category or e.has_rest_days is distinct from j.has_rest_days
        or e.ot_eligibility is distinct from j.ot_eligibility or e.is_trainee is distinct from j.is_trainee or e.trainee_type is distinct from j.trainee_type or e.uan is distinct from j.uan or e.bank_account_no is distinct from j.bank_account_no
        or (coalesce(e.metadata, '{}'::jsonb) || j.metadata) is distinct from e.metadata)`, [env.tenantId, JSON.stringify(known)]);
    bump(env, "employees", "updated", u.rowCount ?? 0);
  }
  const em = await db.query(`insert into employments (id, tenant_id, employee_id, legal_entity_id, worker_category_id, attributes)
      select md5($4::text || ':employments:' || j.employee_code)::uuid, $1::uuid, j.id, j.legal_entity_id, j.worker_category_id, jsonb_build_object('status', 'active', 'source', $3::text)
      from jsonb_to_recordset($2::jsonb) j(${cols}) where not exists (select 1 from employments m where m.tenant_id = $1::uuid and m.employee_id = j.id) on conflict do nothing`, [env.tenantId, JSON.stringify(records), SOURCE_TAG, env.tenantId]);
  bump(env, "employments", "inserted", em.rowCount ?? 0);
  return owner;
}

/** Punches and attendance days computed by the application's engine (see reconcile.ts); rows that already hold the same values are not touched. */
async function attendance(db: PoolClient, env: Env, data: MasterData, owner: Map<string, string>): Promise<number> {
  const events = data.tabs["29_punch_events"] ?? [];
  if (!events.length) return 0;
  const computed = computeDays(data);
  const dayId = (c: { employee: string; date: string }) => rowId(env, "attendance_days", `${c.employee}:${c.date}`);
  const existing = new Map((await db.query<{ k: string; id: string }>(`select employee_id::text || '|' || attendance_date::text k, id::text from attendance_days where tenant_id = $1::uuid and employee_id = any($2::uuid[])`, [env.tenantId, [...owner.values()]])).rows.map((r) => [r.k, r.id]));
  const idFor = (c: { employee: string; date: string }) => existing.get(`${owner.get(c.employee)}|${c.date}`) ?? dayId(c);
  const rows = computed.map((c) => ({ id: idFor(c), employee_id: owner.get(c.employee)!, d: c.date, assigned: c.assigned, detected: c.applied, gross: c.gross, productive: c.productive, brk: c.breakMinutes, gate: c.gatePass, ot: c.overtime, status: DAY_STATUS[c.status] ?? "pending" }));
  const cols = `id uuid, employee_id uuid, d date, assigned text, detected text, gross int, productive int, brk int, gate int, ot int, status text`;
  const fresh = rows.filter((r) => !existing.has(`${r.employee_id}|${r.d}`));
  const known = rows.filter((r) => existing.has(`${r.employee_id}|${r.d}`));
  if (fresh.length) {
    const i = await db.query(`insert into attendance_days (id, tenant_id, employee_id, attendance_date, assigned_shift, detected_shift, gross_span_minutes, productive_minutes, break_minutes, credited_gate_pass_minutes, payable_ot_minutes, status)
      select j.id, $1::uuid, j.employee_id, j.d, j.assigned, j.detected, j.gross, j.productive, j.brk, j.gate, j.ot, j.status from jsonb_to_recordset($2::jsonb) j(${cols}) on conflict do nothing`, [env.tenantId, JSON.stringify(fresh)]);
    bump(env, "attendance_days", "inserted", i.rowCount ?? 0);
  }
  if (known.length) {
    const u = await db.query(`update attendance_days x set assigned_shift = j.assigned, detected_shift = j.detected, gross_span_minutes = j.gross, productive_minutes = j.productive, break_minutes = j.brk, credited_gate_pass_minutes = j.gate, payable_ot_minutes = j.ot, status = j.status, updated_at = now()
      from jsonb_to_recordset($2::jsonb) j(${cols}) where x.id = j.id and x.tenant_id = $1::uuid and x.locked_at is null and (x.assigned_shift is distinct from j.assigned or x.detected_shift is distinct from j.detected or x.gross_span_minutes is distinct from j.gross
        or x.productive_minutes is distinct from j.productive or x.break_minutes is distinct from j.brk or x.credited_gate_pass_minutes is distinct from j.gate or x.payable_ot_minutes is distinct from j.ot or x.status is distinct from j.status)`, [env.tenantId, JSON.stringify(known)]);
    bump(env, "attendance_days", "updated", u.rowCount ?? 0);
  }
  const byDay = new Map(computed.map((c) => [`${c.employee}|${c.date}`, idFor(c)]));
  const punches = events.map((p) => ({ id: rowId(env, "attendance_punches", s(p.event)), day: byDay.get(`${s(p.employee)}|${s(p.date)}`)!, at: `${s(p.punch_date)} ${s(p.time)}:00`, type: s(p.direction).toLowerCase(), source: PUNCH_SOURCE[s(p.source).toLowerCase()] ?? s(p.source).toLowerCase(), device: p.device }));
  const pc = `id uuid, day uuid, at text, type text, source text, device text`;
  const have = new Set((await db.query<{ id: string }>(`select id::text from attendance_punches where tenant_id = $1::uuid and attendance_day_id = any($2::uuid[])`, [env.tenantId, [...new Set(punches.map((p) => p.day))]])).rows.map((r) => r.id));
  const newPunches = punches.filter((p) => !have.has(p.id));
  if (newPunches.length) {
    const i = await db.query(`insert into attendance_punches (id, tenant_id, attendance_day_id, punched_at, type, source, device_reference) select j.id, $1::uuid, j.day, j.at::timestamp at time zone $3, j.type, j.source, j.device from jsonb_to_recordset($2::jsonb) j(${pc}) on conflict do nothing`, [env.tenantId, JSON.stringify(newPunches), env.timezone]);
    bump(env, "attendance_punches", "inserted", i.rowCount ?? 0);
  }
  return rows.length;
}

async function registers(db: PoolClient, env: Env, data: MasterData, refs: Refs, owner: Map<string, string>): Promise<void> {
  const t = data.tabs;
  const base = (code: string, extra: Record<string, unknown>) => ({ code, name: code, status: "active", source: SOURCE_TAG, demo: false, ...extra });
  const emp = (code: unknown) => owner.get(s(code))!;
  await upsertMany(db, env, "leave_ledger_entries", (t["31_leave_ledger"] ?? []).filter((r) => refs.leaveType.has(s(r.leave_type))).map((r): Item => ({ code: s(r.ledger),
    attrs: base(s(r.ledger), { transaction: s(r.transaction).toLowerCase(), days: r.days, effective_date: r.effective, expires_on: r.expires, narration: r.narration, reference: r.reference, leave_type: r.leave_type }), cols: { employee_id: emp(r.employee), leave_type_id: refs.leaveType.get(s(r.leave_type))! } })));
  const shiftIds = new Map((await db.query<{ code: string; id: string }>(`select attributes->>'code' code, id::text from shifts where tenant_id = $1::uuid`, [env.tenantId])).rows.map((r) => [r.code, r.id]));
  await upsertMany(db, env, "shift_assignments", (t["32_shift_roster"] ?? []).filter((r) => shiftIds.has(s(r.shift))).map((r): Item => ({ code: s(r.roster),
    attrs: base(s(r.roster), { from: r.from, to: r.to, rotation_pattern: r.pattern, published_on: r.published_on, published_by: r.published_by, overridden_by_detection: r.overridden === "Y", shift: r.shift }), cols: { employee_id: emp(r.employee), shift_id: shiftIds.get(s(r.shift))! } })));
  await upsertMany(db, env, "attendance_exceptions", (t["33_attendance_exceptions"] ?? []).map((r): Item => ({ code: s(r.exception),
    attrs: base(s(r.exception), { date: r.date, exception_type: r.type, detail: r.detail, detected_on: r.detected_on, severity: r.severity, resolution: r.resolution, resolved_on: r.resolved_on, workflow_status: s(r.status).toLowerCase() }), cols: { employee_id: emp(r.employee) } })));
}

/** Contractor vendors of the sites this company owns, their contracts and the invoices reconciled against attendance. */
async function vendors(db: PoolClient, env: Env, data: MasterData, refs: Refs): Promise<void> {
  const t = data.tabs;
  const list = t["34_vendors"] ?? [];
  if (!list.length) return;
  const entityOfSite = new Map((t["02_locations"] ?? []).map((l) => [s(l.code), s(l.entity)]));
  const base = (code: string, name: string, extra: Record<string, unknown>) => ({ code, name, title: name, status: "active", source: SOURCE_TAG, demo: false, ...extra });
  const orgs = await upsertMany(db, env, "contractor_organizations", list.map((v): Item => ({ code: s(v.code), attrs: base(s(v.code), s(v.name), { engagement: v.engagement, clra_licence: v.clra, pf_code: v.pf_code, esi_code: v.esi_code, workers_deployed: v.workers, worker_classes: v.classes }) })));
  const contracts = await upsertMany(db, env, "contractor_contracts", list.map((v): Item => ({ code: `CT-${s(v.code)}`, attrs: base(`CT-${s(v.code)}`, `${s(v.name)} contract`, { vendor: v.code, site: v.site, contract_from: v.contract_from, contract_to: v.contract_to }),
    cols: { contractor_organization_id: orgs.get(s(v.code))!, legal_entity_id: refs.entity.get(entityOfSite.get(s(v.site)) ?? "")! } })));
  await upsertMany(db, env, "contractor_invoices", (t["35_contractor_invoices"] ?? []).map((i): Item => ({ code: s(i.invoice), attrs: base(s(i.invoice), s(i.invoice), { vendor: i.vendor, period: i.period, site: i.site, days_claimed: i.days_claimed, days_from_attendance: i.days_attendance, rate_per_day: i.rate, claimed_amount: i.claimed, passed_amount: i.passed, workflow_status: s(i.status).toLowerCase(), reconciliation_note: i.note }),
    cols: { contractor_contract_id: contracts.get(`CT-${s(i.vendor)}`)! } })));
}
