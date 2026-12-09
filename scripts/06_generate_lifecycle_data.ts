/**
 * Step 6: hire-to-exit scenario data for the three domain companies (run after 04 and 05).
 *
 * Per company: legal entity → establishment → location → business unit → departments, worker
 * categories, leave types, shifts; the nine people (people + employees + employments, manager chain,
 * linked to their logins); recruitment (requisition → candidate → application → offer); onboarding;
 * 30 working days of attendance with punches; leave balances and requests (approved/pending);
 * shift assignments; job history and movement log (hire, promotion); notice-period and exited
 * employees with offboarding cases and clearance items.
 *
 *   npx tsx scripts/06_generate_lifecycle_data.ts
 *
 * Idempotent per company: skipped when the company already has employees. One transaction per
 * company. All names and identifiers are fictitious. Output: logs/06_lifecycle.log
 */
import { config } from "dotenv";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
import { appendFileSync, mkdirSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { COMPANIES, type Company, type Resource } from "./nucleus/companies";

const LOG = "logs/06_lifecycle.log";
const log = (line: string) => { console.info(line); appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`); };
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const at = (day: string, hhmm: string) => new Date(`${day}T${hhmm}:00+05:30`).toISOString();
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();

type Row = Record<string, unknown>;
async function insert(client: PoolClient, table: string, rows: Row[]) {
  if (!rows.length) return;
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const values: unknown[] = [];
  const tuples = rows.map((r) => `(${columns.map((c) => {
    if (!(c in r)) return "default";
    const v = r[c];
    values.push(v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v);
    return `$${values.length}`;
  }).join(", ")})`);
  await client.query(`insert into "${table}" (${columns.map((c) => `"${c}"`).join(", ")}) values ${tuples.join(", ")}`, values);
}

/** Insert under a savepoint: a table whose shape differs is logged and skipped without aborting the company. */
async function optional(client: PoolClient, table: string, rows: Row[]) {
  await client.query("savepoint optional_insert");
  try { await insert(client, table, rows); await client.query("release savepoint optional_insert"); return true; }
  catch (error) { await client.query("rollback to savepoint optional_insert"); log(`  skipped ${table}: ${(error as Error).message.slice(0, 160)}`); return false; }
}

const LEAVE_TYPES = [
  { code: "EL", name: "Earned Leave", annual: 18, carry: "Yes, up to 45 days" },
  { code: "CL", name: "Casual Leave", annual: 8, carry: "No" },
  { code: "SL", name: "Sick Leave", annual: 10, carry: "No" },
];

async function seedCompany(client: PoolClient, company: Company, tenantId: string, jurisdictionId: string) {
  const id = new Map<string, string>();
  const key = (k: string) => { if (!id.has(k)) id.set(k, randomUUID()); return id.get(k)!; };
  const code = company.key;
  const le = key("le");

  await optional(client, "legal_entities", [{ id: le, tenant_id: tenantId, jurisdiction_id: jurisdictionId, code: `${code}-01`, legal_name: company.legalName, currency_code: "INR", status: "active", root_group_id: le, entity_kind: "company", industry: company.industry, attributes: { registered_city: company.city, pan: `AAACN${1000 + company.slug.length}K`, gstin: `29AAACN${1000 + company.slug.length}K1Z5` } }]);
  await insert(client, "establishments", [{ id: key("est"), tenant_id: tenantId, jurisdiction_id: jurisdictionId, legal_entity_id: le, attributes: { code: `EST-${code}`, name: company.site, type: company.siteType, city: company.city, state: company.state } }]);
  await insert(client, "locations", [{ id: key("loc"), tenant_id: tenantId, establishment_id: key("est"), attributes: { code: `${code}-HQ`, name: company.site, city: company.city, state: company.state, pin: company.pin, establishment_type: company.siteType, status: "active" } }]);
  await insert(client, "business_units", [{ id: key("bu"), tenant_id: tenantId, legal_entity_id: le, attributes: { code: `BU-${code}`, name: company.name } }]);
  const departments = [...new Set(company.people.map((p) => p.department))];
  await insert(client, "departments", departments.map((name, i) => ({ id: key(`dept:${name}`), tenant_id: tenantId, business_unit_id: key("bu"), attributes: { code: `${code}-D${String(i + 1).padStart(2, "0")}`, name, status: "active" } })));
  await insert(client, "worker_categories", [
    { id: key("wc:staff"), tenant_id: tenantId, attributes: { code: "STAFF", name: "Staff — monthly", status: "active" } },
    { id: key("wc:worker"), tenant_id: tenantId, attributes: { code: "WORKER", name: "Worker — wage", status: "active" } },
  ]);
  await insert(client, "leave_types", LEAVE_TYPES.map((t) => ({ id: key(`lt:${t.code}`), tenant_id: tenantId, attributes: { code: t.code, name: t.name, annualEntitlement: t.annual, carryForward: t.carry, unit: "Day", status: "active" } })));
  await insert(client, "shifts", company.shifts.map((s) => ({ id: key(`shift:${s.code}`), tenant_id: tenantId, attributes: { code: s.code, name: s.name, startTime: s.start, endTime: s.end, breakMinutes: s.breakMinutes, status: "active" } })));

  // People and employee records; managers first so the chain resolves.
  const byKey = new Map(company.people.map((p) => [p.key, p]));
  const order: Resource[] = [];
  const visit = (p: Resource) => { if (order.includes(p)) return; if (p.manager) visit(byKey.get(p.manager)!); order.push(p); };
  company.people.forEach(visit);
  for (const [index, p] of order.entries()) {
    const joined = addDays(TODAY, -Math.round(p.joinedYearsAgo * 365) - index * 11);
    const empCode = `${code}${String(1001 + company.people.indexOf(p))}`;
    const worker = company.key === "MFG" && /Operator|Technician|Inspector/.test(p.designation);
    await insert(client, "people", [{ id: key(`person:${p.key}`), tenant_id: tenantId, attributes: { full_name: `${p.first} ${p.last}`, first_name: p.first, last_name: p.last, gender: p.gender, date_of_birth: p.dob, personal_email: `${p.first.toLowerCase()}.${p.last.toLowerCase()}@mail.demo` } }]);
    await insert(client, "employees", [{
      id: key(`emp:${p.key}`), tenant_id: tenantId, employee_code: empCode, first_name: p.first, last_name: p.last, work_email: p.email,
      designation: p.designation, department: p.department, location: company.city, joining_date: joined,
      status: p.state === "exited" ? "exited" : p.state === "notice" ? "notice_period" : "active",
      manager_employee_id: p.manager ? key(`emp:${p.manager}`) : null, basic_salary_minor: p.basicMinor, currency: "INR",
      person_id: key(`person:${p.key}`), legal_entity_id: le, category: worker ? "contract" : "regular", cost_center: `CC-${code}-${p.department.slice(0, 3).toUpperCase()}`,
      date_of_birth: p.dob, metadata: { grade: p.grade, gender: p.gender, demoState: p.state },
    }]);
    await insert(client, "employments", [{ id: key(`employment:${p.key}`), tenant_id: tenantId, employee_id: key(`emp:${p.key}`), legal_entity_id: le, worker_category_id: key(worker ? "wc:worker" : "wc:staff"), attributes: { contractType: worker ? "contract" : "permanent", effectiveFrom: joined, probationMonths: 6, contractReference: `EMP-${empCode}` } }]);
    await insert(client, "employee_job_history", [{ tenant_id: tenantId, employee_id: key(`emp:${p.key}`), movement_type: "joined", effective_from: joined, source: "history", reason: "Joined the company", designation: p.designation, department: p.department }]);
    await optional(client, "employment_movement_logs", [{ tenant_id: tenantId, employee_id: key(`emp:${p.key}`), movement_type: "HIRE", to_company_id: le, effective_date: joined, to_designation: p.designation, to_department: p.department, remarks: "New hire" }]);
  }
  // Link logins to their employee records.
  for (const p of company.people) {
    await client.query(`update memberships m set employee_id = $1 from "user" u where u.id = m.user_id and m.tenant_id = $2 and lower(u.email) = $3`, [key(`emp:${p.key}`), tenantId, p.email]);
  }

  // Recruitment → offer → onboarding (a new joiner for the emp1 role family).
  const hiringManager = byKey.get("manager")!;
  await optional(client, "requisitions", [{ id: key("req"), tenant_id: tenantId, attributes: { code: `REQ-${code}-001`, title: byKey.get("emp1")!.designation, department: byKey.get("emp1")!.department, openings: 2, hiringManager: `${hiringManager.first} ${hiringManager.last}`, status: "approved", location: company.city } }]);
  const candidates = [["Kabir", "Sethi", "offer"], ["Riya", "Nanda", "interview"], ["Omkar", "Patil", "screening"]];
  await optional(client, "candidates", candidates.map(([f, l], i) => ({ id: key(`cand:${i}`), tenant_id: tenantId, attributes: { full_name: `${f} ${l}`, first_name: f, last_name: l, email: `${f!.toLowerCase()}.${l!.toLowerCase()}@candidate.demo`, phone: `+91 98${String(76543210 + i * 1111)}`, source: ["Referral", "LinkedIn", "Careers page"][i], status: "active" } })));
  await optional(client, "offers", [{ id: key("offer"), tenant_id: tenantId, attributes: { candidateName: "Kabir Sethi", designation: byKey.get("emp1")!.designation, ctcMinor: 1_200_000_00, joiningDate: addDays(TODAY, 21), status: "accepted", issuedOn: addDays(TODAY, -5) } }]);

  // Attendance: last 30 calendar days on working weekdays, with in/out punches.
  const days: Row[] = []; const punches: Row[] = [];
  for (const p of company.people) {
    if (p.state === "exited") continue;
    const shift = company.shifts[company.people.indexOf(p) % company.shifts.length]!;
    for (let d = 30; d >= 1; d--) {
      const day = addDays(TODAY, -d);
      if (!company.weekdays.includes(weekday(day))) continue;
      const dayId = randomUUID();
      const absent = (d + company.people.indexOf(p)) % 17 === 0;
      days.push({ id: dayId, tenant_id: tenantId, employee_id: key(`emp:${p.key}`), attendance_date: day, assigned_shift: shift.code, status: absent ? "absent" : "present" });
      if (!absent) {
        const late = (d + company.people.indexOf(p)) % 9 === 0 ? 12 : 0;
        const [h, m] = shift.start.split(":").map(Number) as [number, number];
        const inAt = `${String(h).padStart(2, "0")}:${String(Math.min(59, m + late)).padStart(2, "0")}`;
        const outDay = shift.end < shift.start ? addDays(day, 1) : day;
        punches.push({ id: randomUUID(), tenant_id: tenantId, attendance_day_id: dayId, punched_at: at(day, inAt), type: "in", source: "biometric" });
        punches.push({ id: randomUUID(), tenant_id: tenantId, attendance_day_id: dayId, punched_at: at(outDay, shift.end), type: "out", source: "biometric" });
      }
    }
  }
  await optional(client, "attendance_days", days);
  await insert(client, "attendance_punches", punches);

  // Leave: balances for everyone active, one approved and one pending request.
  const balances: Row[] = [];
  for (const p of company.people.filter((x) => x.state !== "exited")) {
    for (const t of LEAVE_TYPES) balances.push({ tenant_id: tenantId, employee_id: key(`emp:${p.key}`), leave_type: t.code, as_of_date: TODAY, leave_type_id: key(`lt:${t.code}`), attributes: { entitled: t.annual, used: t.code === "EL" ? 3 : 1, balance: t.annual - (t.code === "EL" ? 3 : 1) } });
  }
  if (!(await optional(client, "leave_balances", balances))) await optional(client, "leave_balances", balances.map(({ attributes: _a, leave_type_id: _l, ...rest }) => rest));
  const e1 = key("emp:emp1"); const mgr = key("emp:manager");
  await insert(client, "leave_requests", [
    { tenant_id: tenantId, employee_id: e1, leave_type: "EL", leave_type_id: key("lt:EL"), starts_on: addDays(TODAY, -14), ends_on: addDays(TODAY, -12), requested_days: 3, status: "approved", reason: "Family function", attributes: { approverEmployeeId: mgr } },
    { tenant_id: tenantId, employee_id: e1, leave_type: "CL", leave_type_id: key("lt:CL"), starts_on: addDays(TODAY, 9), ends_on: addDays(TODAY, 9), requested_days: 1, status: "pending", reason: "Personal work", attributes: { approverEmployeeId: mgr } },
  ]);

  // Shift assignments.
  await insert(client, "shift_assignments", company.people.filter((p) => p.state !== "exited").map((p, i) => ({ tenant_id: tenantId, employee_id: key(`emp:${p.key}`), shift_id: key(`shift:${company.shifts[i % company.shifts.length]!.code}`), attributes: { effectiveFrom: addDays(TODAY, -30), status: "active" } })));

  // Promotion for emp1 (performance outcome) recorded in job history and the movement log.
  await optional(client, "employee_job_history", [{ tenant_id: tenantId, employee_id: e1, movement_type: "promotion", effective_from: addDays(TODAY, -60), source: "history", reason: "Annual review: exceeds expectations", designation: byKey.get("emp1")!.designation }]);
  await optional(client, "employment_movement_logs", [{ tenant_id: tenantId, employee_id: e1, movement_type: "PROMOTION", to_company_id: le, from_company_id: le, effective_date: addDays(TODAY, -60), to_designation: byKey.get("emp1")!.designation, remarks: "Promoted after annual review" }]);

  // Exit: notice period (emp2) and exited (emp3) with offboarding cases and clearance.
  for (const [k, state] of [["emp2", "in_progress"], ["emp3", "settled"]] as const) {
    const caseId = key(`off:${k}`);
    const lastDay = state === "settled" ? addDays(TODAY, -20) : addDays(TODAY, 25);
    await optional(client, "offboarding_cases", [{ id: caseId, tenant_id: tenantId, employment_id: key(`employment:${k}`), attributes: { employeeName: `${byKey.get(k)!.first} ${byKey.get(k)!.last}`, exitType: "resignation", resignationDate: addDays(lastDay, -60), lastWorkingDate: lastDay, reason: state === "settled" ? "Higher studies" : "Relocation", status: state } }]);
    await insert(client, "clearance_items", ["IT assets returned", "Finance dues cleared", "Access card returned", "Knowledge transfer"].map((item, i) => ({ tenant_id: tenantId, offboarding_case_id: caseId, attributes: { item, department: ["IT", "Finance", "Admin", "Line manager"][i], status: state === "settled" || i < 2 ? "cleared" : "pending" } })));
  }
  return { employees: company.people.length, attendanceDays: days.length, punches: punches.length, balances: balances.length };
}

async function main() {
  mkdirSync("logs", { recursive: true });
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 3 });
  try {
    const jurisdictionId = (await pool.query<{ id: string }>(`select j.id from jurisdictions j join countries c on c.id = j.country_id where c.iso_code = 'IN' limit 1`)).rows[0]?.id;
    if (!jurisdictionId) throw new Error("India jurisdiction missing.");
    for (const company of COMPANIES) {
      const tenantId = (await pool.query<{ id: string }>(`select id from tenants where slug = $1`, [company.slug])).rows[0]?.id;
      if (!tenantId) throw new Error(`Run step 4 first: ${company.slug}`);
      const existing = (await pool.query<{ n: number }>(`select count(*)::int n from employees where tenant_id = $1`, [tenantId])).rows[0]!.n;
      if (existing > 0) { log(`${company.key}: ${existing} employees exist, skipped`); continue; }
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("set constraints all deferred");
        const result = await seedCompany(client, company, tenantId, jurisdictionId);
        await client.query("commit");
        log(`${company.key} ${company.slug}: ${JSON.stringify(result)}`);
      } catch (error) {
        await client.query("rollback");
        throw new Error(`${company.key}: ${(error as Error).message}`);
      } finally { client.release(); }
    }
  } finally { await pool.end(); }
}

main().catch((error: unknown) => { log(`FAILED: ${(error as Error).message}`); process.exitCode = 1; });
