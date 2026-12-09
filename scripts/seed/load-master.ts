/**
 * Master-data step of the sheet-driven seed: legal entities, locations, org units (departments), designations (job profiles + grades),
 * worker classes, shifts, attendance rules, holiday calendars per location, sanctioned manpower, positions, leave types / policies /
 * accrual rules, loan products and the statutory calendar and forms. All rows come from the validated master-sheet records.
 * Idempotent: keyed by natural codes, updates in place, never deletes. Placeholder rows ("Location master 1" ...) are rewritten in place.
 */
import type { PoolClient } from "pg";
import type { Row } from "./sheet-schema";
import { adoptByName, adoptPlaceholders, bump, idByCode, rowId, tx, upsertAttr, upsertMany, type Env, type Item } from "./db";
import type { MasterData } from "./sheet-reader";

export const SOURCE_TAG = "seed_sheet";
const s = (v: unknown): string => String(v ?? "");
const on = (v: unknown): boolean => v === "Y";
const lower = (v: unknown): string => s(v).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");

export type Refs = {
  entity: Map<string, string>; location: Map<string, string>; dept: Map<string, string>; grade: Map<string, string>; profile: Map<string, string>;
  workerClass: Map<string, string>; leaveType: Map<string, string>; establishment: Map<string, string>; bandOf: Map<string, string>; costCentre: Map<string, string>;
};

const attrs = (code: string, name: string, extra: Record<string, unknown> = {}) => ({ code, name, title: name, status: "active", source: SOURCE_TAG, demo: false, ...extra });

export async function loadMasterData(env: Env, data: MasterData): Promise<Refs> {
  const t = data.tabs;
  const refs: Refs = { entity: new Map(), location: new Map(), dept: new Map(), grade: new Map(), profile: new Map(), workerClass: new Map(), leaveType: new Map(), establishment: new Map(), bandOf: new Map(), costCentre: new Map() };
  await tx(env, async (db) => {
    await legalEntities(db, env, t["01_legal_entities"]!, refs);
    await locations(db, env, t["02_locations"]!, refs);
    await orgUnits(db, env, t["03_org_units"]!, t["01_legal_entities"]!, refs);
    await designations(db, env, t["04_designations"]!, refs);
    await workerClasses(db, env, t["05_worker_classes"]!, refs);
    await shifts(db, env, t["06_shifts"]!, t["02_locations"]!);
    await attendanceRules(db, env, t["07_attendance_rules"]!);
    await holidays(db, env, t["08_holidays"]!, refs, t["02_locations"]!);
    await manpower(db, env, t["09_sanctioned_manpower"]!, refs, t["02_locations"]!);
    await positions(db, env, t["10_positions"]!, refs);
    await leave(db, env, t["13_leave_types"]!, t["14_leave_policies"]!, refs);
    await loanProducts(db, env, t["15_loan_products"]!, refs);
    await statutory(db, env, t["16_statutory_calendar"]!, t["17_statutory_forms"]!, refs);
  });
  return refs;
}

async function legalEntities(db: PoolClient, env: Env, rows: Row[], refs: Refs): Promise<void> {
  const all = (await db.query<{ id: string; code: string; jurisdiction_id: string; entity_kind: string | null; currency_code: string | null; demo: boolean }>(
    `select id::text, code, jurisdiction_id::text, entity_kind, currency_code, coalesce(attributes->>'source', '') <> $2 demo from legal_entities where tenant_id = $1::uuid order by created_at`, [env.tenantId, SOURCE_TAG])).rows;
  const root = all[0];
  if (!root) throw new Error("The company has no legal entity (run the company master-data step first).");
  const rootEst = (await db.query<{ jurisdiction_id: string }>(`select jurisdiction_id::text from establishments where tenant_id = $1::uuid order by created_at limit 1`, [env.tenantId])).rows[0];
  const wanted = new Set(rows.map((r) => s(r.code)));
  // The generic placeholder entity the company was created with is rewritten in place to the first wanted code that does not exist yet.
  const spare = all.filter((e) => e.demo && !wanted.has(e.code));
  for (const r of rows) {
    const code = s(r.code);
    const extra = { source: SOURCE_TAG, cin: r.cin, pan: r.pan, pf_code: r.pf_code, gstin: r.gstin, registered_office: r.registered_office, financial_year: r.financial_year };
    let found = all.find((e) => e.code === code);
    if (!found && spare.length) {
      found = spare.shift()!;
      const u = await db.query(`update legal_entities set code = $2, updated_at = now() where id = $1::uuid`, [found.id, code]);
      bump(env, "legal_entities", "updated", u.rowCount ?? 0);
    }
    let id: string;
    if (found) {
      id = found.id;
      const u = await db.query(`update legal_entities set legal_name = $2, attributes = attributes || $3::jsonb, updated_at = now() where id = $1::uuid and (legal_name is distinct from $2 or (attributes || $3::jsonb) is distinct from attributes)`, [id, s(r.name), JSON.stringify(extra)]);
      bump(env, "legal_entities", "updated", u.rowCount ?? 0);
    } else {
      id = rowId(env, "legal_entities", code);
      const i = await db.query(`insert into legal_entities (id, tenant_id, jurisdiction_id, code, legal_name, currency_code, status, entity_kind, attributes) values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, 'active', $7, $8::jsonb) on conflict do nothing`,
        [id, env.tenantId, root.jurisdiction_id, code, s(r.name), root.currency_code, root.entity_kind, JSON.stringify(extra)]);
      bump(env, "legal_entities", "inserted", i.rowCount ?? 0);
    }
    refs.entity.set(code, id);
    const j = rootEst?.jurisdiction_id ?? root.jurisdiction_id;
    refs.establishment.set(code, await upsertAttr(db, env, "establishments", `EST-${code}`, attrs(`EST-${code}`, `${s(r.name)} establishment`), { legal_entity_id: id, jurisdiction_id: j }));
    await upsertAttr(db, env, "business_units", `BU-${code}`, attrs(`BU-${code}`, `${s(r.name)} business unit`), { legal_entity_id: id });
  }
}

async function locations(db: PoolClient, env: Env, rows: Row[], refs: Refs): Promise<void> {
  await adoptPlaceholders(db, env, "location_master", rows.map((r) => s(r.code)), true);
  await adoptByName(db, env, "locations", rows.map((r) => ({ code: s(r.code), name: s(r.name) })));
  const attrOf = (r: Row) => attrs(s(r.code), s(r.name), { city: r.city, state: r.state, state_code: r.state_code, country: "IN", establishment_type: r.establishment_type, pin: r.pin, factory_licence: r.factory_licence, pt_slab_set: r.pt_slab_set, lwf_set: r.lwf_set, payroll_group: r.payroll_group, factory_act: on(r.factory_act), timezone: r.timezone ?? env.timezone, legal_entity: r.entity });
  const ids = await upsertMany(db, env, "locations", rows.map((r): Item => ({ code: s(r.code), attrs: attrOf(r), cols: { establishment_id: refs.establishment.get(s(r.entity))! } })));
  for (const [code, id] of ids) refs.location.set(code, id);
  await upsertMany(db, env, "location_master", rows.map((r): Item => ({ code: s(r.code), attrs: { ...attrOf(r), effectiveFrom: env.today }, cols: { status: "active" } })), true);
}

async function orgUnits(db: PoolClient, env: Env, rows: Row[], entities: Row[], refs: Refs): Promise<void> {
  const rootEntity = s(entities[0]!.code);
  const bu = (await idByCode(db, env, "business_units", `BU-${rootEntity}`))!;
  const ccEntity = refs.entity.get(rootEntity)!;
  const costCentres = rows.filter((r) => r.cost_centre).map((r): Item => ({ code: s(r.cost_centre), attrs: attrs(s(r.cost_centre), `${s(r.name)} cost centre`, { org_unit: s(r.code) }), cols: { legal_entity_id: ccEntity } }));
  for (const r of rows) if (r.cost_centre) refs.costCentre.set(s(r.code), s(r.cost_centre));
  await upsertMany(db, env, "cost_centers", costCentres);
  await adoptByName(db, env, "departments", rows.map((r) => ({ code: s(r.code), name: s(r.name) })));
  // Parents before children: one batch per level.
  for (const level of [...new Set(rows.map((r) => Number(r.level)))].sort((a, b) => a - b)) {
    const ids = await upsertMany(db, env, "departments", rows.filter((r) => Number(r.level) === level).map((r): Item => ({ code: s(r.code), attrs: attrs(s(r.code), s(r.name), { level: r.level, type: r.type, parent: r.parent, cost_centre: r.cost_centre, primary_location: r.primary_location }),
      cols: { business_unit_id: bu, parent_department_id: r.parent ? refs.dept.get(s(r.parent)) ?? null : null } })));
    for (const [code, id] of ids) refs.dept.set(code, id);
  }
}

async function designations(db: PoolClient, env: Env, rows: Row[], refs: Refs): Promise<void> {
  const byBand = new Map<string, number>();
  for (const r of rows) byBand.set(s(r.band), Math.max(byBand.get(s(r.band)) ?? 0, Number(r.grade_rank)));
  const grades = await upsertMany(db, env, "grades", [...byBand].map(([band, level]): Item => ({ code: `BAND-${band}`, attrs: attrs(`BAND-${band}`, `Band ${band}`, { level, band }) })));
  for (const band of byBand.keys()) refs.grade.set(band, grades.get(`BAND-${band}`)!);
  for (const r of rows) refs.bandOf.set(s(r.code), s(r.band));
  const profiles = await upsertMany(db, env, "job_profiles", rows.map((r): Item => ({ code: s(r.code), attrs: attrs(s(r.code), s(r.title), { band: r.band, grade_rank: r.grade_rank, leave_band: r.leave_band, overtime_default: r.overtime_default, notice_days: r.notice_days, exempt_grace: on(r.exempt_grace), default_leave_scheme: r.default_leave_scheme }), cols: { default_grade_id: refs.grade.get(s(r.band))! } })));
  for (const [code, id] of profiles) refs.profile.set(code, id);
}

async function workerClasses(db: PoolClient, env: Env, rows: Row[], refs: Refs): Promise<void> {
  const ids = await upsertMany(db, env, "worker_categories", rows.map((r): Item => ({ code: s(r.code), attrs: attrs(s(r.code), s(r.label), {
    has_rest_days: on(r.has_rest_days), rest_day_pattern: r.rest_day_pattern, wage_type: lower(r.wage_type), ot_eligibility: lower(r.overtime_eligibility), leave_eligible: r.leave_eligible, statutory_set: r.statutory_set, obligation: r.obligation }) })));
  for (const [code, id] of ids) refs.workerClass.set(code, id);
}

async function shifts(db: PoolClient, env: Env, rows: Row[], _locs: Row[]): Promise<void> {
  await adoptPlaceholders(db, env, "shift_master", rows.map((r) => s(r.code)), true);
  const attrOf = (r: Row) => attrs(s(r.code), s(r.name), { group: r.group, start: r.start, end: r.end, duration_min: r.duration_min, break_paid_min: r.break_paid_min, break_deducted_min: r.break_deducted_min, crosses_midnight: on(r.crosses_midnight), half_day_below_min: r.half_day_below_min, absent_below_min: r.absent_below_min, ot_after_min: r.ot_after_min, auto_detect: on(r.auto_detect) });
  await upsertMany(db, env, "shifts", rows.map((r): Item => ({ code: s(r.code), attrs: attrOf(r) })));
  await upsertMany(db, env, "shift_master", rows.map((r): Item => ({ code: s(r.code), attrs: { ...attrOf(r), effectiveFrom: env.today }, cols: { status: "active" } })), true);
}

async function attendanceRules(db: PoolClient, env: Env, rows: Row[]): Promise<void> {
  await adoptPlaceholders(db, env, "attendance_policies", rows.map((r) => `ATP-${r.shift_hours}H`));
  await upsertMany(db, env, "attendance_policies", rows.map((r): Item => ({ code: `ATP-${r.shift_hours}H`, attrs: attrs(`ATP-${r.shift_hours}H`, `${r.shift_hours}-hour shift rules`, {
    shift_hours: r.shift_hours, half_day_below_min: r.half_day_below_min, absent_below_min: r.absent_below_min, grace_in_min: r.grace_in_min, grace_out_min: r.grace_out_min,
    late_allowed_per_month: r.late_allowed_per_month, long_night_after: r.long_night_after, next_day_relief_until: r.next_day_relief_until }) })));
}

async function holidays(db: PoolClient, env: Env, rows: Row[], refs: Refs, locationRows: Row[]): Promise<void> {
  const j = (await db.query<{ jurisdiction_id: string }>(`select jurisdiction_id::text from holiday_calendars where tenant_id = $1::uuid order by created_at limit 1`, [env.tenantId])).rows[0]?.jurisdiction_id
    ?? (await db.query<{ jurisdiction_id: string }>(`select jurisdiction_id::text from establishments where tenant_id = $1::uuid limit 1`, [env.tenantId])).rows[0]!.jurisdiction_id;
  const entityOf = new Map(locationRows.map((l) => [s(l.code), s(l.entity)]));
  const locationName = new Map(locationRows.map((l) => [s(l.code), s(l.name)]));
  const calendars = await upsertMany(db, env, "holiday_calendars", [...refs.location.keys()].map((loc): Item => ({ code: `HC-${loc}`, attrs: attrs(`HC-${loc}`, `${locationName.get(loc) || loc} holidays`, { location: loc }), cols: { jurisdiction_id: j, establishment_id: refs.establishment.get(entityOf.get(loc) ?? "") ?? null } })));
  const items: Item[] = [];
  for (const r of rows) for (const loc of s(r.applicable_locations).split(",").map((x) => x.trim()).filter((x) => calendars.has(`HC-${x}`))) {
    const code = `H-${loc}-${s(r.date)}`;
    items.push({ code, attrs: attrs(code, s(r.name), { holiday_date: r.date, type: lower(r.type) || "festival", applicable_locations: loc }), cols: { holiday_calendar_id: calendars.get(`HC-${loc}`)! } });
  }
  await upsertMany(db, env, "holidays", items);
}

async function manpower(db: PoolClient, env: Env, rows: Row[], refs: Refs, locationRows: Row[]): Promise<void> {
  await adoptPlaceholders(db, env, "manpower_plan_lines", rows.map((r) => s(r.code)));
  const year = Number(env.today.slice(0, 4));
  const entityOf = new Map(locationRows.map((l) => [s(l.code), s(l.entity)]));
  const entities = [...new Set(rows.map((r) => entityOf.get(s(r.location)) ?? ""))].filter(Boolean);
  const plans = await upsertMany(db, env, "manpower_plans", entities.map((e): Item => ({ code: `MP-${e}-${year}`, attrs: attrs(`MP-${e}-${year}`, `Sanctioned manpower ${year} (${e})`, { year }), cols: { legal_entity_id: refs.entity.get(e)! } })));
  const namesOf = async (table: "job_profiles" | "departments" | "locations") => new Map((await db.query<{ code: string; t: string }>(`select attributes->>'code' code, attributes->>'name' t from ${table} where tenant_id = $1::uuid`, [env.tenantId])).rows.map((r) => [r.code, r.t]));
  const titles = await namesOf("job_profiles");
  const departmentNames = await namesOf("departments");
  const locationNames = await namesOf("locations");
  // The line's display name uses the masters' names; the codes stay in the typed FK columns and `designation`.
  const lineName = (r: Row) => [departmentNames.get(s(r.org_unit)) ?? s(r.org_unit), titles.get(s(r.designation)) ?? s(r.designation), locationNames.get(s(r.location)) ?? s(r.location)].join(" · ");
  await upsertMany(db, env, "manpower_plan_lines", rows.map((r): Item => ({ code: s(r.code), attrs: attrs(s(r.code), lineName(r), { sanctioned: r.sanctioned, filled: r.filled, open_requisitions: r.open_requisitions, effective_from: r.effective_from, designation: r.designation }),
    cols: { department_id: refs.dept.get(s(r.org_unit))!, grade_id: refs.grade.get(refs.bandOf.get(s(r.designation))!)!, job_profile_id: refs.profile.get(s(r.designation))!, location_id: refs.location.get(s(r.location))!, manpower_plan_id: plans.get(`MP-${entityOf.get(s(r.location))}-${year}`)! } })));
  // The vp_* mirror, keyed (year, department, designation title, location).
  const lines = rows.map((r) => ({ id: rowId(env, "vp_manpower_lines", s(r.code)), dept: refs.dept.get(s(r.org_unit))!, title: titles.get(s(r.designation)) ?? s(r.designation), loc: refs.location.get(s(r.location))!, n: Number(r.sanctioned) }));
  const have = (await db.query<{ id: string; dept: string; title: string; loc: string; n: number; status: string }>(`select id::text, department_id::text dept, designation title, location_id::text loc, sanctioned_count n, status from vp_manpower_lines where tenant_id = $1::uuid and plan_year = $2`, [env.tenantId, year])).rows;
  const keyOf = (x: { dept: string; title: string; loc: string }) => `${x.dept}|${x.title}|${x.loc}`;
  const haveBy = new Map(have.map((h) => [keyOf(h), h]));
  const fresh = lines.filter((l) => !haveBy.has(keyOf(l)));
  const changed = lines.filter((l) => { const h = haveBy.get(keyOf(l)); return h && (h.n !== l.n || h.status !== "approved"); });
  if (changed.length) {
    const u = await db.query(`update vp_manpower_lines v set sanctioned_count = c.n, status = 'approved', updated_at = now() from unnest($2::uuid[], $3::int[]) c(id, n) where v.id = c.id and v.tenant_id = $1::uuid`, [env.tenantId, changed.map((c) => haveBy.get(keyOf(c))!.id), changed.map((c) => c.n)]);
    bump(env, "vp_manpower_lines", "updated", u.rowCount ?? 0);
  }
  if (fresh.length) {
    const i = await db.query(`insert into vp_manpower_lines (id, tenant_id, plan_year, department_id, designation, location_id, sanctioned_count, status) select c.id, $1::uuid, $2, c.dept, c.title, c.loc, c.n, 'approved' from unnest($3::uuid[], $4::uuid[], $5::text[], $6::uuid[], $7::int[]) c(id, dept, title, loc, n) on conflict do nothing`,
      [env.tenantId, year, fresh.map((f) => f.id), fresh.map((f) => f.dept), fresh.map((f) => f.title), fresh.map((f) => f.loc), fresh.map((f) => f.n)]);
    bump(env, "vp_manpower_lines", "inserted", i.rowCount ?? 0);
  }
}

async function positions(db: PoolClient, env: Env, rows: Row[], refs: Refs): Promise<void> {
  await upsertMany(db, env, "positions", rows.map((r): Item => {
    const code = s(r.code);
    const band = s(r.grade) || [...refs.grade.keys()][0]!;
    const profileCode = [...refs.bandOf.entries()].find(([, b]) => b === band)?.[0] ?? [...refs.profile.keys()][0]!;
    return { code, attrs: attrs(code, s(r.title), { status: lower(r.status) || "filled", incumbent: r.incumbent, last_incumbent: r.last_incumbent, vacated_on: r.vacated_on, cost_centre: r.cost_centre }),
      cols: { department_id: refs.dept.get(s(r.org_unit))!, grade_id: refs.grade.get(band) ?? [...refs.grade.values()][0]!, job_profile_id: refs.profile.get(profileCode)!, location_id: refs.location.get(s(r.location))! } };
  }));
}

async function leave(db: PoolClient, env: Env, types: Row[], policies: Row[], refs: Refs): Promise<void> {
  const typeIds = await upsertMany(db, env, "leave_types", types.map((r): Item => {
    const code = s(r.code);
    const annual = policies.filter((p) => p.leave_type === code).reduce((m, p) => Math.max(m, Number(p.annual_days)), 0);
    return { code, attrs: attrs(code, s(r.name), { unit: r.unit, accrual: r.accrual, carry_forward: r.carry_forward, year_end_action: r.year_end_action, max_per_month: r.max_per_month, cannot_combine_with: r.cannot_combine_with, expiry_rule: r.expiry_rule, applies_to_bands: r.applies_to_bands, ...(annual ? { annual_days: annual } : {}) }) };
  }));
  for (const [code, id] of typeIds) refs.leaveType.set(code, id);
  const schemes = [...new Set(policies.map((p) => s(p.leave_scheme)).filter(Boolean))];
  await adoptPlaceholders(db, env, "leave_policies", schemes);
  const policyOf = await upsertMany(db, env, "leave_policies", schemes.map((sc): Item => ({ code: sc, attrs: attrs(sc, `Leave scheme ${sc}`) })));
  await adoptPlaceholders(db, env, "accrual_rules", policies.map((p) => s(p.code)));
  await upsertMany(db, env, "accrual_rules", policies.filter((p) => refs.leaveType.get(s(p.leave_type)) && policyOf.get(s(p.leave_scheme))).map((p): Item => ({ code: s(p.code),
    attrs: attrs(s(p.code), `${s(p.leave_band)} ${s(p.leave_type)}`, { leave_band: p.leave_band, leave_type: p.leave_type, annual_days: p.annual_days, frequency: p.frequency, days_per_period: p.days_per_period, wait_months: p.wait_months, credit_date: p.credit_date, monthly_cap: p.monthly_cap }),
    cols: { leave_policy_id: policyOf.get(s(p.leave_scheme))!, leave_type_id: refs.leaveType.get(s(p.leave_type))! } })));
}

async function loanProducts(db: PoolClient, env: Env, rows: Row[], _refs: Refs): Promise<void> {
  await adoptPlaceholders(db, env, "loan_products", rows.map((r) => s(r.code)));
  await upsertMany(db, env, "loan_products", rows.map((r): Item => ({ code: s(r.code), attrs: attrs(s(r.code), s(r.name), { ceiling_multiple: r.ceiling_multiple, max_tenure_months: r.max_tenure_months }) })));
}

async function statutory(db: PoolClient, env: Env, calendar: Row[], forms: Row[], refs: Refs): Promise<void> {
  await adoptPlaceholders(db, env, "compliance_calendar_items", calendar.map((r) => s(r.code)));
  await upsertMany(db, env, "compliance_calendar_items", calendar.map((r): Item => ({ code: s(r.code), attrs: attrs(s(r.code), s(r.name), { authority: r.authority, state: r.state, period: r.period, due_date: r.due_date, owner: r.owner, evidence: r.evidence, workflow_status: lower(r.status), entity: r.entity }), cols: { legal_entity_id: refs.entity.get(s(r.entity))! } })));
  const known = (await db.query<{ id: string; name: string | null; code: string | null }>(`select id::text, lower(attributes->>'name') name, attributes->>'code' code from statutory_forms order by created_at`)).rows;
  if (!known.length) return;
  await adoptPlaceholders(db, env, "statutory_returns", forms.map((r) => s(r.code)));
  await upsertMany(db, env, "statutory_returns", forms.map((r): Item => {
    const match = known.find((k) => k.name === s(r.form).toLowerCase() || k.code === s(r.code).split("-").slice(0, 2).join("-"));
    return { code: s(r.code), attrs: attrs(s(r.code), s(r.form), { act: r.act, state: r.state, location: r.location, period: r.period, generated_on: r.generated_on, filed_on: r.filed_on, workflow_status: lower(r.status) }), cols: { legal_entity_id: refs.entity.get(s(r.entity))!, statutory_form_id: match?.id ?? known[0]!.id } };
  }));
}
