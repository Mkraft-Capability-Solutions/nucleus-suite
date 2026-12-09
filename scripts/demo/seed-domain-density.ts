/**
 * Domain density seeder: gives EVERY employee of every tenant a coherent, linked record set, and repairs the
 * demo rows that the screens could not read (placeholder attributes, duplicate payroll runs, test records).
 *
 *   npx tsx scripts/demo/seed-domain-density.ts            # dry run: one transaction per tenant, rolled back
 *   npx tsx scripts/demo/seed-domain-density.ts --apply    # commit
 *   npx tsx scripts/demo/seed-domain-density.ts --tenant mkraft --apply
 *
 * Sections (each under its own savepoint; a failing section is reported and rolled back alone):
 *   master      normalise employee department/location codes, rename test records, realistic basic salaries
 *   employment  employments + positions + employee_assignments (department, grade, location) for every employee
 *   bands       compensation band per grade (min/max around the grade's real salaries) — feeds compa-ratio
 *   holidays    national holiday calendar for the current and next year
 *   leave       leave balances per employee and type; approved history, pending and rejected requests
 *   attendance  attendance_days for the last 180 days (rest days, holidays and approved leave respected)
 *   performance review participants with final rating and potential for every employee
 *   exits       dated offboarding cases (last working day, reason) for a small set of leavers, separated status
 *   payroll     one finalised run per month (duplicates re-dated), run employees with gross/deductions/net
 *   projects    project board entries with tasks across columns
 *
 * Idempotent: every insert is guarded by NOT EXISTS / ON CONFLICT; re-running adds nothing new.
 * Deterministic: values derive from a hash of the employee id, so two runs produce the same data.
 * All people and values are fictitious. Reads MIGRATION_DATABASE_URL from the environment only.
 */
import { createHash } from "node:crypto";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const APPLY = process.argv.includes("--apply");
const ONLY_TENANT = (() => {
  const index = process.argv.indexOf("--tenant");
  return index >= 0 ? process.argv[index + 1] ?? null : null;
})();

/* ------------------------------------------------------------------ */
/* Deterministic helpers                                               */
/* ------------------------------------------------------------------ */

/** 0 ≤ n < 1 from a stable hash of the inputs. */
function unit(...parts: Array<string | number>): number {
  const digest = createHash("sha256").update(parts.join("|")).digest();
  return digest.readUInt32BE(0) / 0x1_0000_0000;
}
const between = (min: number, max: number, ...seed: Array<string | number>) => Math.round(min + unit(...seed) * (max - min));

const DAY = 86_400_000;
const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
const iso = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY);
const monthKey = (date: Date) => date.toISOString().slice(0, 7);
const isSunday = (date: Date) => date.getUTCDay() === 0;

/* ------------------------------------------------------------------ */
/* Reference vocabularies (demo data, not application logic)          */
/* ------------------------------------------------------------------ */

/** Fixed-date national holidays plus festival dates for the current and next calendar year. */
const HOLIDAYS: Record<number, Array<[string, string]>> = {
  2026: [["2026-01-26", "Republic Day"], ["2026-03-04", "Holi"], ["2026-03-21", "Eid al-Fitr"], ["2026-04-03", "Good Friday"], ["2026-05-01", "Maharashtra Day"], ["2026-08-15", "Independence Day"], ["2026-09-14", "Ganesh Chaturthi"], ["2026-10-02", "Gandhi Jayanti"], ["2026-10-20", "Dussehra"], ["2026-11-09", "Diwali"], ["2026-12-25", "Christmas"]],
  2027: [["2027-01-26", "Republic Day"], ["2027-03-10", "Eid al-Fitr"], ["2027-03-22", "Holi"], ["2027-03-26", "Good Friday"], ["2027-05-01", "Maharashtra Day"], ["2027-08-15", "Independence Day"], ["2027-09-04", "Ganesh Chaturthi"], ["2027-10-02", "Gandhi Jayanti"], ["2027-10-09", "Dussehra"], ["2027-10-29", "Diwali"], ["2027-12-25", "Christmas"]],
};

/** Monthly basic pay (minor units) by seniority keyword in the designation. */
const PAY_TIERS: Array<{ pattern: RegExp; min: number; max: number; tier: number }> = [
  { pattern: /chief|head|director|vice president|\bvp\b|general manager|plant head|cfo|chro|cto/i, min: 22_000_000, max: 38_000_000, tier: 1 },
  { pattern: /principal|architect|senior manager|\bmanager\b|controller/i, min: 11_000_000, max: 19_000_000, tier: 2 },
  { pattern: /senior|lead|specialist|supervisor|consultant|partner/i, min: 7_000_000, max: 11_500_000, tier: 3 },
  { pattern: /engineer|executive|analyst|officer|accountant|recruiter|inspector|planner|designer|developer|coordinator/i, min: 4_000_000, max: 7_500_000, tier: 4 },
  { pattern: /.*/, min: 1_800_000, max: 3_600_000, tier: 5 },
];
const tierOf = (designation: string) => PAY_TIERS.find((entry) => entry.pattern.test(designation)) ?? PAY_TIERS[PAY_TIERS.length - 1]!;

const TEST_NAME = /^(test|demo|dummy|sample|parity)$/i;
const REPLACEMENT_NAMES: Array<[string, string, string]> = [
  ["Meera", "Pillai", "HR Executive"],
  ["Vikram", "Joshi", "Production Associate"],
  ["Sneha", "Kulkarni", "Quality Inspector"],
  ["Rahul", "Deshmukh", "Maintenance Technician"],
];

const EXIT_REASONS = ["resignation", "resignation", "resignation", "retirement", "contract_end", "termination"];
const RATINGS = [1, 2, 3, 3, 3, 4, 4, 5];
const POTENTIAL = ["low", "medium", "medium", "high"];
const PROJECTS: Array<{ title: string; description: string; accent: string; tasks: Array<[string, string, string]> }> = [
  { title: "Payroll statutory readiness FY27", description: "Close every PF, ESI and PT filing gap before the new financial year.", accent: "signal", tasks: [["Reconcile PF challans", "done", "high"], ["Validate ESI wage ceiling", "done", "medium"], ["PT slab update for Maharashtra", "review", "high"], ["Form 16 dry run", "inprogress", "medium"], ["Gratuity provision review", "todo", "low"]] },
  { title: "Plant safety induction refresh", description: "Refresh the safety induction for all plant staff and contract workers.", accent: "status-ok", tasks: [["Update hazard register", "done", "high"], ["Record induction video", "inprogress", "medium"], ["Schedule contractor sessions", "todo", "medium"], ["Collect acknowledgements", "todo", "low"]] },
  { title: "Campus hiring 2027", description: "Graduate engineer trainee hiring across three campuses.", accent: "info", tasks: [["Shortlist campuses", "done", "medium"], ["Publish job postings", "done", "medium"], ["Aptitude test vendor", "review", "high"], ["Panel interviews", "inprogress", "high"], ["Offer roll-out", "todo", "medium"]] },
  { title: "Engagement pulse actions", description: "Act on the quarterly engagement pulse themes.", accent: "agent", tasks: [["Share results with managers", "done", "medium"], ["Team action plans", "inprogress", "medium"], ["Recognition programme refresh", "todo", "low"]] },
];

/* ------------------------------------------------------------------ */
/* Types                                                               */
/* ------------------------------------------------------------------ */

type Employee = {
  id: string; code: string; first: string; last: string; department: string; location: string; designation: string;
  joining: string; status: string; basic: number | null; managerId: string | null;
  /** True for a login with a privileged role or explicit role grants (provisioned personas): never made a leaver. */
  hasUser: boolean; reports: number;
};
type Ctx = { client: PoolClient; tenantId: string; slug: string; employees: Employee[]; log: string[] };

/* ------------------------------------------------------------------ */
/* Small SQL helpers                                                   */
/* ------------------------------------------------------------------ */

async function rows<T>(ctx: Ctx, text: string, values: unknown[] = []): Promise<T[]> {
  return (await ctx.client.query(text, values)).rows as T[];
}
async function one<T>(ctx: Ctx, text: string, values: unknown[] = []): Promise<T | undefined> {
  return (await rows<T>(ctx, text, values))[0];
}
async function exec(ctx: Ctx, text: string, values: unknown[] = []): Promise<number> {
  return (await ctx.client.query(text, values)).rowCount ?? 0;
}
const json = (value: unknown) => JSON.stringify(value);

async function loadEmployees(ctx: Ctx): Promise<void> {
  ctx.employees = await rows<Employee>(ctx, `
    select e.id, e.employee_code code, e.first_name first, e.last_name last, e.department, e.location, e.designation,
           e.joining_date::text joining, coalesce(e.status, 'active') status, e.basic_salary_minor::bigint::float8 basic,
           e.manager_employee_id "managerId",
           exists(select 1 from memberships m where m.tenant_id = e.tenant_id and m.employee_id = e.id
                   and (m.role <> 'employee' or exists(select 1 from membership_roles mr where mr.membership_id = m.id))) "hasUser",
           (select count(*)::int from employees r where r.tenant_id = e.tenant_id and r.manager_employee_id = e.id) reports
      from employees e where e.tenant_id = $1 order by e.employee_code`, [ctx.tenantId]);
}

type Ref = { id: string; code: string | null; name: string | null };
async function refs(ctx: Ctx, table: string): Promise<Ref[]> {
  return rows<Ref>(ctx, `select id, attributes->>'code' code, coalesce(attributes->>'name', attributes->>'title') "name"
                           from "${table}" where tenant_id = $1 and coalesce(record_status, 'active') <> 'archived' order by attributes->>'code' nulls last, created_at`, [ctx.tenantId]);
}
const byKey = (list: Ref[], key: string) => list.find((ref) => ref.code === key || (ref.name ?? "").toLowerCase() === key.toLowerCase());

/* ------------------------------------------------------------------ */
/* Sections                                                            */
/* ------------------------------------------------------------------ */

/** Employee master: department/location codes that resolve, no test records, realistic basic pay. */
async function master(ctx: Ctx): Promise<string> {
  const departments = await refs(ctx, "departments");
  const locations = await refs(ctx, "locations");
  let fixed = 0;
  let renamed = 0;
  let paid = 0;
  const fallbackDepartment = departments.find((ref) => /engineering/i.test(ref.name ?? "")) ?? departments[0];
  const fallbackLocation = locations[0];
  // A basic pay figure shared by more than a quarter of the roster is the flat placeholder the first seed wrote.
  const counts = new Map<number, number>();
  for (const employee of ctx.employees) if (employee.basic !== null) counts.set(employee.basic, (counts.get(employee.basic) ?? 0) + 1);
  const flatValues = new Set([...counts].filter(([, n]) => n > Math.max(5, ctx.employees.length / 4)).map(([value]) => value));
  for (const [index, employee] of ctx.employees.entries()) {
    const updates: Record<string, unknown> = {};
    if (!departments.some((ref) => ref.code === employee.department)) {
      const match = departments.find((ref) => (ref.name ?? "").toLowerCase() === employee.department.toLowerCase())
        ?? departments.find((ref) => (ref.name ?? "").toLowerCase().startsWith(employee.department.split(/[ &]/)[0]!.toLowerCase()))
        ?? fallbackDepartment;
      if (match?.code && match.code !== employee.department) updates.department = match.code;
    }
    if (!locations.some((ref) => ref.code === employee.location)) {
      const city = employee.location.toLowerCase();
      const match = locations.find((ref) => (ref.name ?? "").toLowerCase() === city)
        ?? locations.find((ref) => /bangalore|bengaluru/.test(city) && /bengaluru|bangalore/i.test(ref.name ?? ""))
        ?? locations.find((ref) => /chennai/.test(city) && /oragadam|chennai/i.test(ref.name ?? ""))
        ?? fallbackLocation;
      if (match?.code && match.code !== employee.location) updates.location = match.code;
    }
    // A real sign-in user whose name merely looks like a test record (a "Demo User") keeps their own name and e-mail.
    if (!employee.hasUser && (TEST_NAME.test(employee.first) || TEST_NAME.test(employee.last) || /parity|test/i.test(employee.code))) {
      const [first, last, designation] = REPLACEMENT_NAMES[renamed % REPLACEMENT_NAMES.length]!;
      if (TEST_NAME.test(employee.first) || TEST_NAME.test(employee.last)) {
        updates.first_name = first; updates.last_name = last;
        if (TEST_NAME.test(employee.designation)) updates.designation = designation;
        updates.work_email = `${first}.${last}.${index}@demo.invalid`.toLowerCase();
      }
      if (/parity|test/i.test(employee.code)) {
        const next = await one<{ code: string }>(ctx, `select 'E' || lpad((coalesce(max(substring(employee_code from '^E(\\d+)$')::int), 1000) + 1)::text, 4, '0') code from employees where tenant_id = $1`, [ctx.tenantId]);
        if (next) updates.employee_code = next.code;
      }
      renamed += 1;
    }
    const designation = String(updates.designation ?? employee.designation);
    const tier = tierOf(designation);
    const target = Math.round(between(tier.min, tier.max, employee.id, "basic") / 50_000) * 50_000;
    // Replace the single flat demo figure (or a missing one) with pay that matches the role.
    if (employee.basic === null || flatValues.has(employee.basic)) { updates.basic_salary_minor = target; paid += 1; }
    if (Object.keys(updates).length === 0) continue;
    const columns = Object.keys(updates);
    await exec(ctx, `update employees set ${columns.map((column, i) => `"${column}" = $${i + 3}`).join(", ")}, updated_at = now() where tenant_id = $1 and id = $2`,
      [ctx.tenantId, employee.id, ...columns.map((column) => updates[column])]);
    if (updates.department || updates.location) fixed += 1;
  }
  await loadEmployees(ctx);
  return `${fixed} org codes fixed, ${renamed} test records renamed, ${paid} salaries set`;
}

const BANKS: Array<[string, string]> = [["HDFC Bank", "HDFC0001204"], ["State Bank of India", "SBIN0004521"], ["ICICI Bank", "ICIC0000318"], ["Axis Bank", "UTIB0000562"], ["Kotak Mahindra Bank", "KKBK0000641"]];
const RELATIONS = ["Spouse", "Father", "Mother", "Sibling"];
const KIN_FIRST = ["Anita", "Ramesh", "Sunita", "Prakash", "Kavita", "Suresh", "Meena", "Vinod"];
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

/** Personal and statutory identifiers every employee record needs (fictitious, format-valid values). */
async function personal(ctx: Ctx): Promise<string> {
  let filled = 0;
  for (const employee of ctx.employees) {
    const letter = (salt: string, index: number) => LETTERS[between(0, LETTERS.length - 1, employee.id, salt, index)]!;
    const digits = (salt: string, length: number) => Array.from({ length }, (_, index) => String(between(0, 9, employee.id, salt, index))).join("");
    const tier = tierOf(employee.designation).tier;
    // Seniority sets a plausible age band; every employee is at least 21 on their joining date.
    const age = between(tier <= 2 ? 40 : tier === 3 ? 32 : 23, tier <= 2 ? 56 : tier === 3 ? 44 : 34, employee.id, "age");
    const birth = new Date(Date.UTC(today.getUTCFullYear() - age, between(0, 11, employee.id, "bm"), between(1, 28, employee.id, "bd")));
    const [bank, ifsc] = BANKS[between(0, BANKS.length - 1, employee.id, "bank")]!;
    const joined = new Date(`${employee.joining.slice(0, 10)}T00:00:00Z`);
    filled += await exec(ctx, `update employees set
        date_of_birth = coalesce(date_of_birth, $3::date),
        pan_number = coalesce(pan_number, $4), aadhaar_last4 = coalesce(aadhaar_last4, $5), uan = coalesce(uan, $6),
        esic_number = coalesce(esic_number, $7), bank_name = coalesce(bank_name, $8), bank_ifsc = coalesce(bank_ifsc, $9),
        bank_account_no = coalesce(bank_account_no, $10), emergency_contact_name = coalesce(emergency_contact_name, $11),
        emergency_contact_phone = coalesce(emergency_contact_phone, $12), emergency_contact_relation = coalesce(emergency_contact_relation, $13),
        probation_end_date = coalesce(probation_end_date, $14::date), updated_at = now()
      where tenant_id = $1 and id = $2 and (date_of_birth is null or pan_number is null or bank_account_no is null or uan is null or emergency_contact_name is null or probation_end_date is null)`,
      [ctx.tenantId, employee.id, iso(birth),
        `${letter("p", 0)}${letter("p", 1)}${letter("p", 2)}P${employee.last.charAt(0).toUpperCase() || "K"}${digits("pan", 4)}${letter("p", 9)}`,
        digits("aad", 4), `10${digits("uan", 10)}`, (employee.basic ?? 0) <= 2_100_000 ? `31${digits("esic", 15)}` : null,
        bank, ifsc, digits("acct", 12), `${KIN_FIRST[between(0, KIN_FIRST.length - 1, employee.id, "kin")]} ${employee.last}`,
        `+91 9${digits("phone", 9)}`, RELATIONS[between(0, RELATIONS.length - 1, employee.id, "rel")], iso(addDays(joined, 180))]);
  }
  return `${filled} employee records completed`;
}

/** A few expatriate / international workers with home-host countries, visa dates, work permits and payroll currency. */
async function expatriates(ctx: Ctx): Promise<string> {
  const plan: Array<{ home: string; host: string; currency: string; visa: string; issuer: string; expiryOffset: number; permitOffset: number }> = [
    { home: "DE", host: "IN", currency: "EUR", visa: "Employment visa (E)", issuer: "IN", expiryOffset: 6, permitOffset: 40 },
    { home: "US", host: "IN", currency: "USD", visa: "Employment visa (E)", issuer: "IN", expiryOffset: 28, permitOffset: 75 },
    { home: "JP", host: "IN", currency: "JPY", visa: "Business visa (B)", issuer: "IN", expiryOffset: 58, permitOffset: 120 },
    { home: "IN", host: "AE", currency: "AED", visa: "UAE employment residence visa", issuer: "AE", expiryOffset: 88, permitOffset: 150 },
    { home: "GB", host: "IN", currency: "GBP", visa: "Employment visa (E)", issuer: "IN", expiryOffset: -3, permitOffset: 12 },
  ];
  const candidates = ctx.employees.filter((employee) => employee.status === "active" && !employee.hasUser && tierOf(employee.designation).tier <= 3)
    .sort((a, b) => unit(a.id, "expat") - unit(b.id, "expat"));
  const already = await one<{ n: number }>(ctx, `select count(*)::int n from employees where tenant_id = $1 and is_expatriate`, [ctx.tenantId]);
  if ((already?.n ?? 0) > 0) return `${already!.n} expatriates already recorded`;
  const sponsor = await one<{ id: string }>(ctx, `select id from legal_entities where tenant_id = $1 order by created_at limit 1`, [ctx.tenantId]);
  let marked = 0;
  for (const [index, employee] of candidates.slice(0, Math.min(plan.length, Math.max(1, Math.round(ctx.employees.length / 15)))).entries()) {
    const entry = plan[index]!;
    const issued = addDays(today, entry.expiryOffset - 365 * 2);
    marked += await exec(ctx, `update employees set is_expatriate = true, home_country = $3, host_country = $4, tax_residency_country = $4,
        base_currency = 'INR', payroll_currency = $5, sponsor_entity_id = $6, visa_type = $7, visa_issuing_country = $8,
        visa_issue_date = $9::date, visa_expiry_date = $10::date, visa_entry_type = 'MULTIPLE',
        work_permit_number = $11, work_permit_expiry_date = $12::date, updated_at = now()
      where tenant_id = $1 and id = $2`,
      [ctx.tenantId, employee.id, entry.home, entry.host, entry.currency, sponsor?.id ?? null, entry.visa, entry.issuer,
        iso(issued), iso(addDays(today, entry.expiryOffset)), `WP-${entry.host}-${employee.code}`, iso(addDays(today, entry.permitOffset))]);
  }
  return `${marked} expatriates`;
}

/** Document expiry rows carry a real expiry date, spread from already expired to four months out. */
async function documentExpiries(ctx: Ctx): Promise<string> {
  const updated = await exec(ctx, `update document_expiries set attributes = (attributes - 'code' - 'demo' - 'title' - 'description' - 'effectiveFrom')
      || jsonb_build_object('expires_on', (current_date + ((abs(hashtext(id::text)) % 135) - 15))::text, 'status', 'active'), updated_at = now()
    where tenant_id = $1 and attributes->>'expires_on' is null`, [ctx.tenantId]);
  return `${updated} document expiries dated`;
}

/** Employment + position + assignment for every employee. */
async function employment(ctx: Ctx): Promise<string> {
  const entity = await one<{ id: string }>(ctx, `select id from legal_entities where tenant_id = $1 order by created_at limit 1`, [ctx.tenantId]);
  if (!entity) return "skipped: no legal entity";
  const categories = await refs(ctx, "worker_categories");
  const departments = await refs(ctx, "departments");
  const locations = await refs(ctx, "locations");
  const grades = await refs(ctx, "grades");
  const profiles = await refs(ctx, "job_profiles");
  if (!categories.length || !departments.length || !locations.length || !grades.length || !profiles.length) return "skipped: master data missing";
  const category = (designation: string) =>
    byKey(categories, /trainee|apprentice/i.test(designation) ? "Trainee" : /operator|technician|associate|fitter|welder|helper/i.test(designation) ? "Worker" : "Staff") ?? categories[0]!;
  // Letter grades run senior → junior (A is the most senior); numbered grades (G-001 …) run junior → senior.
  // `ordered` is always senior first, so tier 1 → ordered[0] (bounded by the grades this tenant defines).
  const lettered = grades.filter((grade) => /^[A-Z]$/.test(grade.code ?? ""));
  const ordered = lettered.length > 0
    ? [...lettered].sort((a, b) => (a.code ?? "").localeCompare(b.code ?? ""))
    : [...grades].sort((a, b) => (b.code ?? "").localeCompare(a.code ?? "", undefined, { numeric: true }));
  const gradeFor = (designation: string) => ordered[Math.min(tierOf(designation).tier - 1, ordered.length - 1)]!;

  let employments = 0;
  let assignments = 0;
  for (const employee of ctx.employees) {
    let employmentId = (await one<{ id: string }>(ctx, `select id from employments where tenant_id = $1 and employee_id = $2 order by created_at desc limit 1`, [ctx.tenantId, employee.id]))?.id;
    if (!employmentId) {
      employmentId = (await one<{ id: string }>(ctx, `insert into employments (tenant_id, employee_id, legal_entity_id, worker_category_id, attributes)
        values ($1, $2, $3, $4, $5) returning id`, [ctx.tenantId, employee.id, entity.id, category(employee.designation).id,
        json({ start_date: employee.joining.slice(0, 10), employment_type: "permanent", employeeCode: employee.code, employeeName: `${employee.first} ${employee.last}` })]))!.id;
      employments += 1;
    }
    const has = await one<{ id: string }>(ctx, `select id from employee_assignments where tenant_id = $1 and employment_id = $2 limit 1`, [ctx.tenantId, employmentId]);
    if (has) continue;
    const department = byKey(departments, employee.department) ?? departments[0]!;
    const location = byKey(locations, employee.location) ?? locations[0]!;
    const grade = gradeFor(employee.designation);
    const profile = profiles.find((ref) => (ref.name ?? "").toLowerCase() === employee.designation.toLowerCase()) ?? profiles[between(0, profiles.length - 1, employee.id, "profile")]!;
    const positionCode = `POS-${employee.code}`;
    const position = (await one<{ id: string }>(ctx, `select id from positions where tenant_id = $1 and attributes->>'code' = $2`, [ctx.tenantId, positionCode]))
      ?? (await one<{ id: string }>(ctx, `insert into positions (tenant_id, department_id, grade_id, job_profile_id, location_id, record_status, attributes)
           values ($1, $2, $3, $4, $5, 'filled', $6) returning id`, [ctx.tenantId, department.id, grade.id, profile.id, location.id,
           json({ code: positionCode, name: `${employee.designation} — ${department.name}`, title: `${employee.designation} — ${department.name}`, Status: "Filled", Grade: grade.code, Location: location.code, "Org unit": department.code, "Position code": positionCode, "Current incumbent": employee.code, fte: 1 })]))!;
    await exec(ctx, `insert into employee_assignments (tenant_id, employment_id, department_id, grade_id, location_id, position_id, manager_employee_id, attributes)
      values ($1, $2, $3, $4, $5, $6, $7, $8)`, [ctx.tenantId, employmentId, department.id, grade.id, location.id, position.id, employee.managerId,
      json({ effectiveFrom: employee.joining.slice(0, 10), reason: "hire" })]);
    assignments += 1;
  }
  // A position with a current incumbent is filled: the column (read by the vacancy count) must agree with the attributes.
  const filled = await exec(ctx, `update positions set record_status = 'filled', updated_at = now()
    where tenant_id = $1 and record_status = 'active' and (attributes->>'Status' = 'Filled' or nullif(attributes->>'Current incumbent', '') is not null)`, [ctx.tenantId]);
  return `${employments} employments, ${assignments} assignments, ${filled} positions marked filled`;
}

/** One compensation band per grade, centred on the grade's actual pay so compa-ratios spread around 1.0. */
async function bands(ctx: Ctx): Promise<string> {
  const stats = await rows<{ grade_id: string; code: string; median: number; n: number }>(ctx, `
    select g.id grade_id, g.attributes->>'code' code, percentile_cont(0.5) within group (order by e.basic_salary_minor)::float8 median, count(*)::int n
      from employees e
      join employments em on em.tenant_id = e.tenant_id and em.employee_id = e.id
      join employee_assignments ea on ea.tenant_id = em.tenant_id and ea.employment_id = em.id
      join grades g on g.tenant_id = ea.tenant_id and g.id = ea.grade_id
     where e.tenant_id = $1 and e.basic_salary_minor is not null
     group by g.id, g.attributes->>'code'`, [ctx.tenantId]);
  let written = 0;
  for (const stat of stats) {
    // Midpoint slightly above the median (a market-led band), spread ±25 %.
    const mid = Math.round((stat.median * 1.04) / 50_000) * 50_000;
    const attributes = { min_minor: Math.round(mid * 0.75), mid_minor: mid, max_minor: Math.round(mid * 1.25), currency: "INR", basis: "monthly_basic", name: `Grade ${stat.code} band` };
    const existing = await one<{ id: string; attributes: Record<string, unknown> }>(ctx, `select id, attributes from compensation_bands where tenant_id = $1 and grade_id = $2 order by created_at limit 1`, [ctx.tenantId, stat.grade_id]);
    if (existing && Number(existing.attributes.min_minor) > 0 && Number(existing.attributes.max_minor) > 0 && existing.attributes.basis === "monthly_basic") continue;
    if (existing) await exec(ctx, `update compensation_bands set attributes = attributes || $3::jsonb, updated_at = now() where tenant_id = $1 and id = $2`, [ctx.tenantId, existing.id, json(attributes)]);
    else await exec(ctx, `insert into compensation_bands (tenant_id, grade_id, attributes) values ($1, $2, $3)`, [ctx.tenantId, stat.grade_id, json(attributes)]);
    written += 1;
  }
  return `${written} bands`;
}

async function holidays(ctx: Ctx): Promise<string> {
  const calendar = await one<{ id: string }>(ctx, `select id from holiday_calendars where tenant_id = $1 order by created_at limit 1`, [ctx.tenantId]);
  if (!calendar) return "skipped: no holiday calendar";
  let added = 0;
  for (const year of [today.getUTCFullYear(), today.getUTCFullYear() + 1]) {
    for (const [date, name] of HOLIDAYS[year] ?? []) {
      const exists = await one(ctx, `select 1 from holidays where tenant_id = $1 and (attributes->>'holiday_date' = $2 or (attributes->>'name' = $3 and attributes->>'holiday_date' is null and $4::int = ${today.getUTCFullYear()}))`, [ctx.tenantId, date, name, year]);
      if (exists) {
        await exec(ctx, `update holidays set attributes = attributes || $4::jsonb where tenant_id = $1 and attributes->>'name' = $2 and attributes->>'holiday_date' is null and $3::int = ${today.getUTCFullYear()}`,
          [ctx.tenantId, name, year, json({ holiday_date: date, applicable_locations: "all", type: "national" })]);
        continue;
      }
      await exec(ctx, `insert into holidays (tenant_id, holiday_calendar_id, attributes) values ($1, $2, $3)`,
        [ctx.tenantId, calendar.id, json({ name, title: name, holiday_date: date, applicable_locations: "all", type: "national", code: `HOL-${date}` })]);
      added += 1;
    }
  }
  return `${added} holidays`;
}

function holidaySet(): Set<string> {
  return new Set(Object.values(HOLIDAYS).flat().map(([date]) => date));
}

type LeaveType = { id: string; code: string; name: string };
async function leaveTypes(ctx: Ctx): Promise<LeaveType[]> {
  return rows<LeaveType>(ctx, `select id, attributes->>'code' code, attributes->>'name' "name" from leave_types
    where tenant_id = $1 and attributes->>'code' ~ '^[A-Z]{2,4}$' and coalesce(record_status, 'active') <> 'archived'`, [ctx.tenantId]);
}

async function leave(ctx: Ctx): Promise<string> {
  const types = await leaveTypes(ctx);
  const type = (code: string) => types.find((entry) => entry.code === code);
  const el = type("EL"); const cl = type("CL"); const sl = type("SL");
  if (!el || !cl || !sl) return "skipped: EL/CL/SL leave types missing";
  // A malformed leave type (a sentence stored as its code) is retired so pickers never show it.
  const retired = await exec(ctx, `update leave_types set record_status = 'archived', updated_at = now() where tenant_id = $1 and attributes->>'code' !~ '^[A-Z]{2,4}$' and record_status <> 'archived'`, [ctx.tenantId]);
  const holidaysOn = holidaySet();
  let balances = 0;
  let requests = 0;
  for (const employee of ctx.employees) {
    for (const [entry, entitlement] of [[el, 18], [cl, 8], [sl, 8]] as const) {
      const used = between(0, Math.floor(entitlement / 2), employee.id, entry.code, "used");
      balances += await exec(ctx, `insert into leave_balances (tenant_id, employee_id, leave_type, balance, as_of_date, expires_at)
        values ($1, $2, $3, $4, $5, $6) on conflict (tenant_id, employee_id, leave_type) do nothing`,
        [ctx.tenantId, employee.id, entry.code, entitlement - used, iso(today), `${today.getUTCFullYear()}-12-31`]);
    }
    const existing = await one<{ n: number }>(ctx, `select count(*)::int n from leave_requests where tenant_id = $1 and employee_id = $2`, [ctx.tenantId, employee.id]);
    if ((existing?.n ?? 0) >= 2) continue;
    const joined = new Date(`${employee.joining.slice(0, 10)}T00:00:00Z`);
    // Approved history in three different months (no overlap), each span skipping Sundays and holidays.
    const plan: Array<{ type: LeaveType; offsetDays: number; days: number; status: string; reason: string }> = [
      { type: el, offsetDays: -between(200, 300, employee.id, "el"), days: between(3, 5, employee.id, "eld"), status: "approved", reason: "Family function" },
      { type: cl, offsetDays: -between(110, 170, employee.id, "cl"), days: between(1, 2, employee.id, "cld"), status: "approved", reason: "Personal work" },
      { type: sl, offsetDays: -between(20, 80, employee.id, "sl"), days: between(1, 2, employee.id, "sld"), status: "approved", reason: "Fever" },
    ];
    if (unit(employee.id, "pending") < 0.18) plan.push({ type: el, offsetDays: between(8, 40, employee.id, "pend"), days: between(2, 4, employee.id, "pendd"), status: "pending", reason: "Planned vacation" });
    if (unit(employee.id, "rejected") < 0.08) plan.push({ type: cl, offsetDays: -between(85, 100, employee.id, "rej"), days: 2, status: "rejected", reason: "Personal work" });
    for (const item of plan) {
      let start = addDays(today, item.offsetDays);
      while (isSunday(start) || holidaysOn.has(iso(start))) start = addDays(start, 1);
      if (start < joined) continue;
      let end = start;
      for (let counted = 1; counted < item.days;) {
        end = addDays(end, 1);
        if (!isSunday(end) && !holidaysOn.has(iso(end))) counted += 1;
      }
      requests += await exec(ctx, `insert into leave_requests (tenant_id, employee_id, leave_type, leave_type_id, starts_on, ends_on, requested_days, status, reason, attributes)
        select $1, $2, $3, $4, $5, $6, $7, $8, $9, $10
         where not exists (select 1 from leave_requests where tenant_id = $1 and employee_id = $2 and daterange(starts_on, ends_on, '[]') && daterange($5::date, $6::date, '[]'))`,
        [ctx.tenantId, employee.id, item.type.code, item.type.id, iso(start), iso(end), item.days, item.status, item.reason, json({ source: "demo_seed" })]);
    }
  }
  // A request is applied for before it starts: seeded rows get a realistic application time instead of "now".
  const backdated = await exec(ctx, `update leave_requests set
      created_at = least(now() - interval '1 day' * (1 + abs(hashtext(id::text)) % 9), starts_on::timestamptz - interval '1 day' * (5 + abs(hashtext(id::text || 'lead')) % 16)),
      updated_at = now()
    where tenant_id = $1 and attributes->>'source' = 'demo_seed' and created_at::date >= starts_on`, [ctx.tenantId]);
  const backdatedPending = await exec(ctx, `update leave_requests set created_at = now() - interval '1 day' * (1 + abs(hashtext(id::text)) % 9)
    where tenant_id = $1 and attributes->>'source' = 'demo_seed' and status like 'pending%' and created_at > now() - interval '12 hours'`, [ctx.tenantId]);
  return `${balances} balances, ${requests} requests, ${retired} malformed types retired, ${backdated + backdatedPending} application dates set`;
}

async function attendance(ctx: Ctx): Promise<string> {
  const holidaysOn = holidaySet();
  const shifts = (await rows<{ s: string }>(ctx, `select distinct assigned_shift s from attendance_days where tenant_id = $1 and assigned_shift ~ '^SH-'`, [ctx.tenantId])).map((row) => row.s);
  const shiftOf = (employee: Employee) => (shifts.length ? shifts[between(0, shifts.length - 1, employee.id, "shift")]! : "GEN");
  let inserted = 0;
  for (const employee of ctx.employees) {
    if (employee.status !== "active" && employee.status !== "on_leave") continue;
    const leaveDays = new Set<string>();
    for (const span of await rows<{ s: string; e: string }>(ctx, `select starts_on::text s, ends_on::text e from leave_requests where tenant_id = $1 and employee_id = $2 and status = 'approved'`, [ctx.tenantId, employee.id])) {
      for (let day = new Date(`${span.s}T00:00:00Z`); iso(day) <= span.e; day = addDays(day, 1)) leaveDays.add(iso(day));
    }
    const joined = employee.joining.slice(0, 10);
    const values: unknown[] = [];
    const tuples: string[] = [];
    for (let back = 180; back >= 0; back -= 1) {
      const day = addDays(today, -back);
      const date = iso(day);
      if (date < joined) continue;
      const roll = unit(employee.id, date);
      const status = isSunday(day) ? "rest_day" : holidaysOn.has(date) ? "holiday" : leaveDays.has(date) ? "leave"
        : roll < 0.025 ? "absent" : roll < 0.06 ? "half_day" : "present";
      const worked = status === "present" ? between(470, 545, employee.id, date, "m") : status === "half_day" ? between(230, 270, employee.id, date, "m") : 0;
      const ot = status === "present" && roll > 0.93 ? between(30, 120, employee.id, date, "ot") : 0;
      const breakMinutes = worked > 0 ? (status === "present" ? 60 : 15) : 0;
      const base = values.length;
      values.push(ctx.tenantId, employee.id, date, shiftOf(employee), worked + breakMinutes + ot, worked + ot, breakMinutes, ot, status);
      tuples.push(`($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, $${base + 5}, $${base + 6}, $${base + 7}, $${base + 8}, $${base + 9})`);
    }
    if (tuples.length === 0) continue;
    inserted += await exec(ctx, `insert into attendance_days (tenant_id, employee_id, attendance_date, assigned_shift, gross_span_minutes, productive_minutes, break_minutes, payable_ot_minutes, status)
      values ${tuples.join(", ")} on conflict (tenant_id, employee_id, attendance_date) do nothing`, values);
  }
  return `${inserted} attendance days`;
}

async function performance(ctx: Ctx): Promise<string> {
  const cycle = await one<{ id: string }>(ctx, `select id from review_cycles where tenant_id = $1 order by created_at desc limit 1`, [ctx.tenantId]);
  const template = await one<{ id: string }>(ctx, `select id from review_templates where tenant_id = $1 order by created_at limit 1`, [ctx.tenantId]);
  if (!cycle || !template) return "skipped: no review cycle/template";
  // Placeholder participants written by the generic filler get real ratings instead of a label.
  const repaired = await exec(ctx, `update review_participants rp
       set attributes = (rp.attributes - 'name' - 'title' - 'description' - 'code' - 'demo') || jsonb_build_object(
             'final_rating', 1 + (abs(hashtext(rp.employee_id::text || 'rating')) % 5),
             'potential', (array['low','medium','medium','high'])[1 + abs(hashtext(rp.employee_id::text || 'potential')) % 4],
             'status', 'completed', 'self_rating', 2 + (abs(hashtext(rp.employee_id::text || 'self')) % 4)), updated_at = now()
     where rp.tenant_id = $1 and rp.attributes->>'final_rating' is null`, [ctx.tenantId]);
  let added = 0;
  for (const employee of ctx.employees) {
    const rating = RATINGS[between(0, RATINGS.length - 1, employee.id, "rating")]!;
    added += await exec(ctx, `insert into review_participants (tenant_id, employee_id, manager_employee_id, review_cycle_id, review_template_id, attributes)
      select $1, $2, $3, $4, $5, $6 where not exists (select 1 from review_participants where tenant_id = $1 and employee_id = $2 and review_cycle_id = $4)`,
      [ctx.tenantId, employee.id, employee.managerId, cycle.id, template.id,
        json({ final_rating: rating, potential: POTENTIAL[between(0, POTENTIAL.length - 1, employee.id, "potential")], self_rating: Math.min(5, rating + between(0, 1, employee.id, "self")), status: "completed", employeeCode: employee.code, employeeName: `${employee.first} ${employee.last}` })]);
  }
  return `${added} participants, ${repaired} repaired`;
}

/** Dated exits: existing offboarding cases get a leaver, last working day and reason; a few more are added. */
async function exits(ctx: Ctx): Promise<string> {
  const cases = await rows<{ id: string; employment_id: string; attributes: Record<string, unknown>; employee_id: string }>(ctx, `
    select oc.id, oc.employment_id, oc.attributes, em.employee_id from offboarding_cases oc
      join employments em on em.tenant_id = oc.tenant_id and em.id = oc.employment_id
     where oc.tenant_id = $1 order by oc.created_at`, [ctx.tenantId]);
  // Leavers must not be people who sign in or manage a team; about 9 % of the roster leaves.
  const eligible = ctx.employees.filter((employee) => !employee.hasUser && employee.reports === 0);
  const target = Math.max(1, Math.round(ctx.employees.length * 0.09));
  // At most one leaver per department (departments of two or more people), so no team shows a freak 50–100 % rate.
  const departmentSize = new Map<string, number>();
  for (const employee of ctx.employees) departmentSize.set(employee.department, (departmentSize.get(employee.department) ?? 0) + 1);
  const leavers: Employee[] = [];
  const usedDepartments = new Set<string>();
  const take = (employee: Employee | undefined) => {
    if (!employee || leavers.length >= target || leavers.includes(employee)) return;
    if (usedDepartments.has(employee.department) || (departmentSize.get(employee.department) ?? 0) < 3) return;
    leavers.push(employee);
    usedDepartments.add(employee.department);
  };
  for (const entry of cases) take(eligible.find((candidate) => candidate.id === entry.employee_id));
  for (const employee of [...eligible].sort((a, b) => unit(a.id, "exit") - unit(b.id, "exit"))) take(employee);
  const leaverIds = new Set(leavers.map((employee) => employee.id));
  // A case whose employee is not a leaver is a withdrawn resignation: no last working day, employee active.
  let withdrawn = 0;
  for (const entry of cases) {
    if (leaverIds.has(entry.employee_id)) continue;
    withdrawn += await exec(ctx, `update offboarding_cases set attributes = (attributes - 'last_working_day' - 'code' - 'demo' - 'title' - 'description') || $3::jsonb, updated_at = now()
      where tenant_id = $1 and id = $2 and coalesce(attributes->>'status', '') <> 'withdrawn'`, [ctx.tenantId, entry.id, json({ status: "withdrawn", reason: "resignation_withdrawn", source: "demo_seed" })]);
    if (entry.attributes.source === "demo_seed") {
      await exec(ctx, `update employees set status = 'active', updated_at = now() where tenant_id = $1 and id = $2 and status = 'separated'`, [ctx.tenantId, entry.employee_id]);
      await exec(ctx, `update employments set attributes = attributes - 'end_date', updated_at = now() where tenant_id = $1 and id = $2`, [ctx.tenantId, entry.employment_id]);
    }
  }
  let dated = 0;
  for (const employee of leavers) {
    // Spread last working days over the last 20 months so both twelve-month windows carry exits.
    // The first two leavers are still serving notice (last working day ahead); the rest have left.
    const lastDay = leavers.indexOf(employee) < 2 ? addDays(today, between(6, 40, employee.id, "notice")) : addDays(today, -between(10, 600, employee.id, "lwd"));
    const resigned = addDays(lastDay, -30);
    const reason = EXIT_REASONS[between(0, EXIT_REASONS.length - 1, employee.id, "reason")]!;
    const employment = await one<{ id: string }>(ctx, `select id from employments where tenant_id = $1 and employee_id = $2 order by created_at desc limit 1`, [ctx.tenantId, employee.id]);
    if (!employment) continue;
    const attributes = { last_working_day: iso(lastDay), resigned_on: iso(resigned), reason, status: lastDay < today ? "completed" : "in_progress", ff_state: lastDay < addDays(today, -45) ? "settled" : "pending", source: "demo_seed",
      name: `Exit — ${employee.first} ${employee.last}`, employeeCode: employee.code, employeeName: `${employee.first} ${employee.last}` };
    const existing = cases.find((entry) => entry.employee_id === employee.id);
    if (existing) {
      await exec(ctx, `update offboarding_cases set attributes = (attributes - 'code' - 'demo' - 'title' - 'description') || $3::jsonb, updated_at = now() where tenant_id = $1 and id = $2`,
        [ctx.tenantId, existing.id, json(attributes)]);
    } else {
      const created = await one<{ id: string }>(ctx, `insert into offboarding_cases (tenant_id, employment_id, attributes) values ($1, $2, $3) returning id`, [ctx.tenantId, employment.id, json(attributes)]);
      for (const [item, owner] of [["IT asset return", "IT"], ["Finance clearance", "Finance"], ["Manager handover", "Manager"]] as const) {
        await exec(ctx, `insert into clearance_items (tenant_id, offboarding_case_id, attributes) values ($1, $2, $3)`,
          [ctx.tenantId, created!.id, json({ item_name: item, owner, status: attributes.status === "completed" ? "cleared" : "pending", blocking: item !== "Manager handover", cleared_on: attributes.status === "completed" ? iso(lastDay) : null })]);
      }
    }
    if (lastDay >= today) {
      // Serving notice: the person is still employed, so undo a separation written by an earlier run.
      await exec(ctx, `update employees set status = 'active', updated_at = now() where tenant_id = $1 and id = $2 and status = 'separated'`, [ctx.tenantId, employee.id]);
      await exec(ctx, `update employments set attributes = attributes - 'end_date', updated_at = now() where tenant_id = $1 and id = $2`, [ctx.tenantId, employment.id]);
    }
    if (lastDay < today) {
      await exec(ctx, `update employees set status = 'separated', updated_at = now() where tenant_id = $1 and id = $2 and status <> 'separated'`, [ctx.tenantId, employee.id]);
      // No attendance after the last working day.
      await exec(ctx, `delete from attendance_days where tenant_id = $1 and employee_id = $2 and attendance_date > $3::date`, [ctx.tenantId, employee.id, iso(lastDay)]);
      await exec(ctx, `update employments set attributes = attributes || $3::jsonb, updated_at = now() where tenant_id = $1 and id = $2`, [ctx.tenantId, employment.id, json({ end_date: iso(lastDay) })]);
    }
    dated += 1;
  }
  // Clearance items written as placeholders get a real item name and state.
  await exec(ctx, `update clearance_items set attributes = (attributes - 'code' - 'demo' - 'title' - 'description') || jsonb_build_object('item_name', coalesce(attributes->>'item_name', 'Exit clearance'), 'status', coalesce(nullif(attributes->>'status', 'active'), 'pending'))
    where tenant_id = $1 and attributes->>'item_name' is null`, [ctx.tenantId]);
  await loadEmployees(ctx);
  return `${dated} dated exits, ${withdrawn} withdrawn`;
}

/** One run per month: duplicate runs are re-dated to earlier months; every run gets its employees and true totals. */
async function payroll(ctx: Ctx): Promise<string> {
  const runs = await rows<{ id: string; period: string; pay_group_id: string; created_at: string }>(ctx, `select id, period, pay_group_id, created_at::text from payroll_runs where tenant_id = $1 order by created_at`, [ctx.tenantId]);
  if (runs.length === 0) return "skipped: no payroll runs";
  const structure = await one<{ id: string; pay_group_id: string }>(ctx, `select id, pay_group_id from salary_structures where tenant_id = $1 order by created_at limit 1`, [ctx.tenantId]);
  if (!structure) return "skipped: no salary structure";
  // Months: the latest closed month backwards, one per existing run.
  const months: string[] = [];
  for (let index = 0; index < runs.length; index += 1) months.push(monthKey(new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1 - index, 1))));
  months.reverse();
  for (const [index, run] of runs.entries()) {
    const period = months[index]!;
    const [year, month] = period.split("-").map(Number) as [number, number];
    const start = `${period}-01`;
    const end = iso(new Date(Date.UTC(year, month, 0)));
    const payPeriod = (await one<{ id: string }>(ctx, `select id from pay_periods where tenant_id = $1 and pay_group_id = $2 and attributes->>'code' = $3`, [ctx.tenantId, run.pay_group_id, period]))
      ?? (await one<{ id: string }>(ctx, `insert into pay_periods (tenant_id, pay_group_id, attributes) values ($1, $2, $3) returning id`, [ctx.tenantId, run.pay_group_id, json({ code: period, start_date: start, end_date: end })]))!;
    await exec(ctx, `update payroll_runs set period = $3, pay_period_id = $4, finalized_at = coalesce(finalized_at, $5::date + interval '3 days'), updated_at = now() where tenant_id = $1 and id = $2`,
      [ctx.tenantId, run.id, period, payPeriod.id, end]);
  }
  let lines = 0;
  for (const employee of ctx.employees) {
    if (employee.basic === null) continue;
    const assignment = (await one<{ id: string }>(ctx, `select id from employee_salary_assignments where tenant_id = $1 and employee_id = $2 order by created_at desc limit 1`, [ctx.tenantId, employee.id]))
      ?? (await one<{ id: string }>(ctx, `insert into employee_salary_assignments (tenant_id, employee_id, pay_group_id, salary_structure_id, attributes) values ($1, $2, $3, $4, $5) returning id`,
        [ctx.tenantId, employee.id, structure.pay_group_id, structure.id, json({ basic_minor: employee.basic, effective_from: employee.joining.slice(0, 10) })]))!;
    await exec(ctx, `update employee_salary_assignments set attributes = (attributes - 'code' - 'demo' - 'title' - 'description' - 'name') || $3::jsonb where tenant_id = $1 and id = $2`, [ctx.tenantId, assignment.id, json({ basic_minor: employee.basic })]);
    for (const [index, run] of runs.entries()) {
      const period = months[index]!;
      const monthEnd = `${period}-28`;
      if (employee.joining.slice(0, 10) > monthEnd) continue;
      const basic = employee.basic;
      const gross = Math.round(basic * 2);
      // Demo statutory deductions: PF 12 % of basic capped at the wage ceiling, professional tax and an income-tax estimate.
      const pf = Math.round(Math.min(basic, 1_500_000) * 0.12);
      const pt = 20_000;
      const tds = gross > 10_000_000 ? Math.round(gross * 0.12) : gross > 5_000_000 ? Math.round(gross * 0.05) : 0;
      const deductions = pf + pt + tds;
      const existing = await one<{ id: string }>(ctx, `select id from payroll_run_employees where tenant_id = $1 and payroll_run_id = $2 and employee_id = $3`, [ctx.tenantId, run.id, employee.id]);
      const attributes = { gross_minor: gross, deductions_minor: deductions, net_minor: gross - deductions, basic_minor: basic, pf_minor: pf, pt_minor: pt, tds_minor: tds, status: "finalized", period, employeeCode: employee.code, employeeName: `${employee.first} ${employee.last}` };
      if (existing) await exec(ctx, `update payroll_run_employees set attributes = (attributes - 'code' - 'demo' - 'title' - 'description' - 'name') || $3::jsonb, salary_assignment_id = $4 where tenant_id = $1 and id = $2`, [ctx.tenantId, existing.id, json(attributes), assignment.id]);
      else { await exec(ctx, `insert into payroll_run_employees (tenant_id, payroll_run_id, employee_id, salary_assignment_id, attributes) values ($1, $2, $3, $4, $5)`, [ctx.tenantId, run.id, employee.id, assignment.id, json(attributes)]); lines += 1; }
    }
  }
  // Run headers carry the true totals of their employees.
  await exec(ctx, `update payroll_runs r set employee_count = t.n, gross_minor = t.gross, deductions_minor = t.ded, net_minor = t.net, currency = 'INR', updated_at = now()
    from (select payroll_run_id, count(*)::int n, sum((attributes->>'gross_minor')::bigint) gross, sum((attributes->>'deductions_minor')::bigint) ded, sum((attributes->>'net_minor')::bigint) net
            from payroll_run_employees where tenant_id = $1 and attributes ? 'gross_minor' group by payroll_run_id) t
   where r.tenant_id = $1 and r.id = t.payroll_run_id`, [ctx.tenantId]);
  return `${runs.length} runs re-dated (${months[0]} … ${months[months.length - 1]}), ${lines} run lines`;
}

/** Every exit case carries the standard clearance items, each naming the leaver, owner and whether it blocks F&F. */
async function clearance(ctx: Ctx): Promise<string> {
  const cases = await rows<{ id: string; name: string | null; code: string | null; status: string | null; lwd: string | null }>(ctx, `
    select oc.id, oc.attributes->>'employeeName' "name", oc.attributes->>'employeeCode' code, oc.attributes->>'status' status, oc.attributes->>'last_working_day' lwd
      from offboarding_cases oc where oc.tenant_id = $1 and oc.attributes ? 'last_working_day'`, [ctx.tenantId]);
  const standard: Array<[string, string, boolean]> = [["IT asset return", "IT", true], ["Finance clearance", "Finance", true], ["Manager handover", "Manager", false]];
  let added = 0;
  let completed = 0;
  for (const entry of cases) {
    const cleared = entry.status === "completed";
    for (const [item, owner, blocking] of standard) {
      const attributes = { item_name: item, owner, blocking: blocking ? "Yes" : "No", leaver: entry.name, leaverCode: entry.code, status: cleared ? "cleared" : "pending", cleared_on: cleared ? entry.lwd : null };
      const existing = await one<{ id: string }>(ctx, `select id from clearance_items where tenant_id = $1 and offboarding_case_id = $2 and attributes->>'item_name' = $3 limit 1`, [ctx.tenantId, entry.id, item]);
      if (existing) completed += await exec(ctx, `update clearance_items set attributes = attributes || $3::jsonb, updated_at = now() where tenant_id = $1 and id = $2 and attributes->>'leaver' is null`, [ctx.tenantId, existing.id, json(attributes)]);
      else added += await exec(ctx, `insert into clearance_items (tenant_id, offboarding_case_id, attributes) values ($1, $2, $3)`, [ctx.tenantId, entry.id, json(attributes)]);
    }
  }
  // Generic placeholder items on these cases (named "Exit clearance") take the leaver too, so no row shows blanks.
  completed += await exec(ctx, `update clearance_items ci set attributes = ci.attributes || jsonb_build_object('leaver', oc.attributes->>'employeeName', 'leaverCode', oc.attributes->>'employeeCode', 'owner', coalesce(ci.attributes->>'owner', 'HR'), 'blocking', coalesce(ci.attributes->>'blocking', 'No'))
      from offboarding_cases oc where ci.tenant_id = $1 and oc.tenant_id = ci.tenant_id and oc.id = ci.offboarding_case_id and ci.attributes->>'leaver' is null and oc.attributes ? 'employeeName'`, [ctx.tenantId]);
  return `${added} items added, ${completed} completed`;
}

/** Component lines per run employee (earnings that sum to gross, statutory deductions) — set-based. */
async function payrollLines(ctx: Ctx): Promise<string> {
  const components = await refs(ctx, "pay_components");
  const find = (pattern: RegExp) => components.find((ref) => pattern.test(ref.name ?? ""));
  const basic = find(/^basic/i); const hra = find(/house rent/i); const special = find(/special/i); const pf = find(/provident/i); const pt = find(/professional tax/i);
  if (!basic || !hra || !special || !pf || !pt) return "skipped: pay components missing";
  const inserted = await exec(ctx, `
    with members as (
      select m.id, (m.attributes->>'basic_minor')::bigint basic, (m.attributes->>'gross_minor')::bigint gross,
             (m.attributes->>'pf_minor')::bigint pf, (m.attributes->>'pt_minor')::bigint pt
        from payroll_run_employees m
       where m.tenant_id = $1 and m.attributes ? 'gross_minor'
         and not exists (select 1 from payroll_lines l where l.tenant_id = m.tenant_id and l.payroll_run_employee_id = m.id)
    ), lines as (
      select id, $2::uuid component, 'earning' kind, $7::text label, basic amount from members
      union all select id, $3::uuid, 'earning', $8, round(basic * 0.4)::bigint from members
      union all select id, $4::uuid, 'earning', $9, gross - basic - round(basic * 0.4)::bigint from members
      union all select id, $5::uuid, 'deduction', $10, pf from members where pf > 0
      union all select id, $6::uuid, 'deduction', $11, pt from members where pt > 0
    )
    insert into payroll_lines (tenant_id, payroll_run_employee_id, pay_component_id, attributes)
    select $1, id, component, jsonb_build_object('code', label, 'kind', kind, 'amount_minor', amount) from lines where amount > 0`,
    [ctx.tenantId, basic.id, hra.id, special.id, pf.id, pt.id, basic.name, hra.name, special.name, pf.name, pt.name]);
  return `${inserted} payroll lines`;
}

/** Submitted manager and self responses for every rated participant that has none — set-based. */
async function reviewResponses(ctx: Ctx): Promise<string> {
  const inserted = await exec(ctx, `
    with rated as (
      select p.id, p.employee_id, p.manager_employee_id, (p.attributes->>'final_rating')::int rating,
             coalesce((p.attributes->>'self_rating')::int, (p.attributes->>'final_rating')::int) self_rating
        from review_participants p
       where p.tenant_id = $1 and p.attributes ? 'final_rating'
         and not exists (select 1 from review_responses r where r.tenant_id = p.tenant_id and r.review_participant_id = p.id and r.attributes ? 'ratings')
    ), rows as (
      select id, coalesce(manager_employee_id, employee_id) rater, 'manager' relationship, rating r from rated
      union all select id, employee_id, 'self', self_rating from rated
    )
    insert into review_responses (tenant_id, review_participant_id, rater_employee_id, attributes)
    select $1, id, rater, jsonb_build_object('relationship', relationship, 'status', 'submitted',
             'ratings', jsonb_build_object('Delivery', r, 'Collaboration', greatest(1, least(5, r + (abs(hashtext(id::text || relationship)) % 3) - 1)), 'Ownership', r),
             'summary', case relationship when 'self' then 'Self assessment for the cycle.' else 'Manager assessment for the cycle.' end)
      from rows`, [ctx.tenantId]);
  return `${inserted} review responses`;
}

async function projects(ctx: Ctx): Promise<string> {
  const active = ctx.employees.filter((employee) => employee.status === "active");
  if (active.length === 0) return "skipped: no employees";
  let added = 0;
  for (const [index, project] of PROJECTS.entries()) {
    const exists = await one(ctx, `select 1 from project_workforce where tenant_id = $1 and attributes->>'kind' = 'project' and attributes->>'title' = $2`, [ctx.tenantId, project.title]);
    if (exists) continue;
    const members = Array.from({ length: Math.min(4, active.length) }, (_, offset) => active[(index * 5 + offset * 3) % active.length]!.id);
    const created = await one<{ id: string }>(ctx, `insert into project_workforce (tenant_id, status, attributes) values ($1, 'active', $2) returning id`,
      [ctx.tenantId, json({ kind: "project", title: project.title, description: project.description, accent: project.accent, visibility: "all", member_employee_ids: [...new Set(members)], due_date: iso(addDays(today, 30 + index * 21)) })]);
    for (const [taskIndex, [title, column, priority]] of project.tasks.entries()) {
      await exec(ctx, `insert into project_workforce (tenant_id, status, attributes) values ($1, 'active', $2)`,
        [ctx.tenantId, json({ kind: "task", project_id: created!.id, title, column, priority, assignee_employee_id: members[taskIndex % members.length], due_date: iso(addDays(today, 5 + taskIndex * 7)) })]);
    }
    added += 1;
  }
  return `${added} projects`;
}

/* ------------------------------------------------------------------ */
/* Runner                                                              */
/* ------------------------------------------------------------------ */

const SECTIONS: Array<[string, (ctx: Ctx) => Promise<string>]> = [
  ["master", master], ["personal", personal], ["expatriates", expatriates], ["documentExpiries", documentExpiries], ["employment", employment], ["bands", bands], ["holidays", holidays], ["leave", leave],
  ["exits", exits], ["clearance", clearance], ["attendance", attendance], ["performance", performance], ["payroll", payroll], ["payrollLines", payrollLines], ["reviewResponses", reviewResponses], ["projects", projects],
];

async function seedTenant(pool: Pool, tenant: { id: string; slug: string }): Promise<string[]> {
  const client = await pool.connect();
  const ctx: Ctx = { client, tenantId: tenant.id, slug: tenant.slug, employees: [], log: [] };
  try {
    await client.query("begin");
    await client.query("set local lock_timeout = '15s'");
    await client.query("set local statement_timeout = '120s'");
    await loadEmployees(ctx);
    for (const [name, section] of SECTIONS) {
      await client.query("savepoint section");
      try {
        ctx.log.push(`${name}: ${await section(ctx)}`);
        await client.query("release savepoint section");
      } catch (error) {
        await client.query("rollback to savepoint section");
        ctx.log.push(`${name}: FAILED ${(error as Error).message.slice(0, 200)}`);
      }
    }
    await client.query(APPLY ? "commit" : "rollback");
    return ctx.log;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 6, keepAlive: true, keepAliveInitialDelayMillis: 10_000 });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  try {
    const tenants = (await pool.query<{ id: string; slug: string }>(
      `select t.id, t.slug from tenants t where exists (select 1 from employees e where e.tenant_id = t.id) and ($1::text is null or t.slug = $1) order by t.slug`, [ONLY_TENANT])).rows;
    const results = await Promise.all(tenants.map(async (tenant) => ({ slug: tenant.slug, log: await seedTenant(pool, tenant) })));
    for (const result of results) {
      console.info(result.slug);
      for (const line of result.log) console.info(`   ${line}`);
    }
    console.info(APPLY ? "Committed." : "Dry run — rolled back. Pass --apply to commit.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Domain seeding failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
