import { randomUUID } from "node:crypto";
import { type Db, exec, one, rows } from "./db";
import { seedExistingUsers, findExistingUsers } from "./existing-users";
import { allocate, DOMAIN_PACKS, LEVEL_PAY_INR_MINOR, LEVEL_SHARE } from "./domains";
import { between, pick, unit } from "./hash";
import { packFor, packForCurrency } from "./names";
import type { DemoOptions } from "./options";
import { NamePicker } from "./picker";
import type { CurrencyRow, ReportBuilder, SampleRow } from "./report";
import { demoTag } from "./tags";

export type TenantRow = { id: string; slug: string; name: string; currency: string };
type Entity = { id: string; code: string; name: string; currency: string; kind: string; country: string; parent: string | null };
export type CreatedEmployee = {
  id: string; code: string; first: string; last: string; department: string; departmentName: string; designation: string; level: number;
  entity: Entity; location: string; currency: string; basicMinor: number; joining: string; expat: boolean; homeCountry: string; hostCountry: string;
  visaExpiry: string | null; permitExpiry: string | null;
};

const DAY = 86_400_000;
const iso = (date: Date) => date.toISOString().slice(0, 10);
const todayUtc = () => { const now = new Date(); return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())); };
/** Visa / work-permit expiry offsets in days, cycled across expatriates: covers the 7, 30 and 60 day alert windows. */
const EXPIRY_OFFSETS = [5, 24, 52, 140, 320, 610] as const;
/** Default joining window when the options give none: up to this many years back, at least a month ago. */
const DEFAULT_TENURE_YEARS = 8;
const MIN_TENURE_DAYS = 30;
const FIRST_JOINED_SHARE = 0.35;
const HOME_ENTITY_WEIGHT = 3;
const OWN_CURRENCY_SHARE = 0.6;
const SPLIT_LEGS = [70, 30] as const;
/** Share of new hires (at least RECENT_JOINERS_MIN) who joined in the last month, so joiner KPIs are not empty. */
const RECENT_JOINER_SHARE = 0.03;
const RECENT_JOINERS_MIN = 3;
const RECENT_WINDOW_DAYS = 28;

/** Units of the group currency per unit of `currency`: manual rate, stored snapshot, or the pack's indicative rate. */
export async function fxRate(db: Db, tenantId: string, currency: string, group: string, options: DemoOptions): Promise<number> {
  if (currency === group) return 1;
  if (options.multiCurrency.fxSource === "manual" && options.multiCurrency.manualRates[currency]) return options.multiCurrency.manualRates[currency]!;
  const stored = await one<{ rate: string }>(db, `select attributes->>'rate' rate from exchange_rate_snapshots where tenant_id = $1 and attributes->>'code' = $2
    order by attributes->>'effective_at' desc nulls last limit 1`, [tenantId, `FX-${currency}-${group}`]);
  if (stored?.rate && Number(stored.rate) > 0) return Number(stored.rate);
  const pack = packForCurrency(currency); const groupPack = packForCurrency(group);
  return pack && groupPack ? pack.indicativeInrPerUnit / groupPack.indicativeInrPerUnit : 1;
}

async function loadEntities(db: Db, tenantId: string): Promise<Entity[]> {
  return rows<Entity>(db, `select le.id, le.code, le.legal_name "name", le.currency_code currency, le.entity_kind kind, lower(j.code) country, le.parent_legal_entity_id parent
    from legal_entities le join jurisdictions j on j.id = le.jurisdiction_id where le.tenant_id = $1 and le.status = 'active' order by le.code`, [tenantId]);
}

/** Creates the legal entity named in the options inside the batch transaction (rolled back on a dry run) and returns its id. */
async function createLegalEntity(db: Db, tenant: TenantRow, options: DemoOptions, name: string): Promise<string> {
  const country = options.countries[0]!;
  const jurisdiction = await one<{ id: string }>(db, `select id from jurisdictions where lower(code) = $1 order by created_at limit 1`, [country]);
  if (!jurisdiction) throw new Error(`No jurisdiction for ${country} is not in the catalogue.`);
  const count = await one<{ n: number }>(db, `select count(*)::int n from legal_entities where tenant_id = $1`, [tenant.id]);
  const code = `LE${String((count?.n ?? 0) + 1).padStart(3, "0")}-${randomUUID().slice(0, 6).toUpperCase()}`;
  const created = await one<{ id: string }>(db, `insert into legal_entities (tenant_id, jurisdiction_id, code, legal_name, currency_code, entity_kind)
    values ($1, $2, $3, $4, $5, 'company') returning id`, [tenant.id, jurisdiction.id, code, name, packFor(country).currency]);
  if (!created) throw new Error("The legal entity could not be created.");
  return created.id;
}

function nextCode(existing: string[], fallbackPrefix: string): (offset: number) => string {
  const parsed = existing.map((c) => /^(.*?)(\d+)$/.exec(c)).filter((m): m is RegExpExecArray => Boolean(m));
  const counts = new Map<string, number>();
  for (const m of parsed) counts.set(m[1]!, (counts.get(m[1]!) ?? 0) + 1);
  const prefix = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallbackPrefix;
  const same = parsed.filter((m) => m[1] === prefix);
  const width = Math.max(4, ...same.map((m) => m[2]!.length));
  // A company with no coded employees starts at 0001; one that has employees continues above 1000.
  const max = same.length ? Math.max(1000, ...same.map((m) => Number(m[2]))) : 0;
  return (offset) => `${prefix}${String(max + 1 + offset).padStart(width, "0")}`;
}

/** Ranks existing grade values most senior first (letters ascending, numbers descending). */
export function gradeLadder(values: string[]): string[] {
  const unique = [...new Set(values.filter((v) => /^[A-Z]$|^G\d+$/.test(v)))];
  return unique.sort((a, b) => {
    const na = /^G(\d+)$/.exec(a); const nb = /^G(\d+)$/.exec(b);
    if (na && nb) return Number(nb[1]) - Number(na[1]);
    return a.localeCompare(b);
  });
}

async function resolveDepartments(db: Db, tenantId: string, options: DemoOptions, batchId: string, report: ReportBuilder) {
  const pack = DOMAIN_PACKS[options.companyDomain];
  const existing = await rows<{ code: string; name: string }>(db, `select attributes->>'code' code, attributes->>'name' "name" from departments
    where tenant_id = $1 and attributes->>'code' is not null and coalesce(record_status, 'active') <> 'archived'`, [tenantId]);
  const next = nextCode(existing.map((d) => d.code), "DEP-");
  let created = 0;
  const resolved: Array<{ code: string; name: string; weight: number; designations: readonly string[] }> = [];
  for (const department of pack.departments) {
    const weight = options.departmentMix?.[department.name] ?? department.weight;
    if (weight <= 0) continue;
    let match = existing.find((d) => d.name?.toLowerCase() === department.name.toLowerCase());
    if (!match) {
      match = { code: next(created), name: department.name };
      // A new department joins the business unit of the tenant's first department.
      await exec(db, `insert into departments (tenant_id, business_unit_id, attributes)
        select $1::uuid, (select business_unit_id from departments where tenant_id = $1 order by created_at limit 1), $2::jsonb`,
        [tenantId, JSON.stringify({ code: match.code, name: match.name, status: "active", ...demoTag(batchId) })]);
      existing.push(match); created += 1;
    }
    resolved.push({ code: match.code, name: match.name, weight, designations: department.designations });
  }
  if (created) report.warnings.push(`${created} department(s) added for the ${options.companyDomain} domain.`);
  return resolved;
}

/**
 * Creates employees (person + employee row, tagged with the batch) until the tenant has exactly `headcount`
 * employees. Sign-in personas and any existing employees count toward the headcount.
 */
export async function seedEmployees(db: Db, tenant: TenantRow, options: DemoOptions, batchId: string, report: ReportBuilder): Promise<CreatedEmployee[]> {
  const existing = await rows<{ code: string; name: string; grade: string | null; legal_entity_id: string | null; location: string }>(db, `
    select employee_code code, first_name || ' ' || last_name "name", coalesce(metadata->>'grade', metadata->>'Band') grade, legal_entity_id, location
      from employees where tenant_id = $1`, [tenant.id]);
  let needed = options.headcount - existing.length;
  const pendingUsers = (await findExistingUsers(db, tenant.id, options.emailDomain)).filter((u) => !u.employeeId && !u.membershipEmployeeId).length;
  if (needed < 0) { report.warnings.push(`${tenant.slug} already has ${existing.length} employees, above the requested ${options.headcount}; none created.`); return []; }
  if (needed === 0 && !pendingUsers && !options.linkExistingUsers) return [];

  let entityChoice: string = options.legalEntity;
  if (options.newLegalEntityName) entityChoice = await createLegalEntity(db, tenant, options, options.newLegalEntityName);
  const entities = await loadEntities(db, tenant.id);
  if (!entities.length) throw new Error(`${tenant.slug} has no active legal entity.`);
  let candidates = entityChoice === "auto" ? entities.filter((e) => e.kind !== "holding") : entities.filter((e) => e.id === entityChoice);
  if (!candidates.length) candidates = entityChoice === "auto" ? entities : [];
  if (!candidates.length) throw new Error(`Legal entity ${entityChoice} is not in ${tenant.slug}.`);
  if (options.multiCurrency.enabled && options.multiCurrency.assignment === "entity" && options.multiCurrency.currencies.length) {
    const filtered = candidates.filter((e) => options.multiCurrency.currencies.includes(e.currency));
    if (filtered.length) candidates = filtered;
  }
  const locations = await rows<{ code: string }>(db, `select attributes->>'code' code from locations where tenant_id = $1 and attributes->>'code' is not null order by created_at`, [tenant.id]);
  if (!locations.length) throw new Error(`${tenant.slug} has no location.`);
  const locationFor = (entity: Entity) => {
    const counts = new Map<string, number>();
    for (const e of existing) if (e.legal_entity_id === entity.id) counts.set(e.location, (counts.get(e.location) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? locations[0]!.code;
  };
  const ladder = gradeLadder(existing.map((e) => e.grade ?? ""));
  const gradeFor = (level: number) => ladder.length ? ladder[Math.min(ladder.length - 1, Math.floor((level / LEVEL_SHARE.length) * ladder.length))]! : `G${7 - level}`;
  const departments = await resolveDepartments(db, tenant.id, options, batchId, report);
  const code = nextCode(existing.map((e) => e.code), "E");
  const picker = new NamePicker(tenant.slug, batchId, existing.map((e) => e.name));
  const rates = new Map<string, number>();
  const rate = async (currency: string) => {
    if (!rates.has(currency)) rates.set(currency, await fxRate(db, tenant.id, currency, tenant.currency, options));
    return rates.get(currency)!;
  };
  const today = todayUtc();
  const from = options.joiningDateRange ? new Date(`${options.joiningDateRange.from}T00:00:00Z`) : new Date(today.getTime() - DEFAULT_TENURE_YEARS * 365 * DAY);
  const to = options.joiningDateRange ? new Date(`${options.joiningDateRange.to}T00:00:00Z`) : new Date(today.getTime() - MIN_TENURE_DAYS * DAY);

  // Existing app users (never invented) become the first employees, inside the headcount, so they come first in the code sequence.
  const home = candidates[0]!;
  const userEmployees = await seedExistingUsers(db, tenant.id, options.emailDomain, options.linkExistingUsers, {
    department: departments[0]!.code, designation: departments[0]!.designations[0]!, level: LEVEL_SHARE.length, location: locationFor(home), legalEntityId: home.id,
    currency: home.currency, basicMinor: Math.round(LEVEL_PAY_INR_MINOR[0]![0] / (await rate(home.currency)) / 100) * 100, joining: iso(from), managerId: null, grade: gradeFor(0),
  }, code, 0, batchId, report, options.ownerEmail);
  needed -= userEmployees.employees;
  const codeOffset = userEmployees.employees;
  const top = await one<{ id: string }>(db, `select id from employees where tenant_id = $1 order by designation_level desc, joining_date, employee_code limit 1`, [tenant.id]);


  // Exact allocation: departments by weight, then levels by the seniority pyramid within each department.
  const perDepartment = allocate(needed, departments.map((d) => d.weight));
  const slots: Array<{ department: (typeof departments)[number]; level: number }> = [];
  departments.forEach((department, i) => {
    allocate(perDepartment[i]!, LEVEL_SHARE).forEach((n, level) => { for (let k = 0; k < n; k += 1) slots.push({ department, level }); });
  });
  const entityWeights = candidates.map((e) => (e.currency === tenant.currency ? HOME_ENTITY_WEIGHT : 1));
  const perEntity = allocate(needed, entityWeights);
  const entityOfSlot: Entity[] = [];
  candidates.forEach((e, i) => { for (let k = 0; k < perEntity[i]!; k += 1) entityOfSlot.push(e); });
  // Spread entities across departments deterministically.
  entityOfSlot.sort((a, b) => unit(batchId, a.code, "spread") - unit(batchId, b.code, "spread") || a.code.localeCompare(b.code));

  const created: CreatedEmployee[] = [];
  const leadByDepartment = new Map<string, string>();
  const expatCount = Math.round(needed * options.expatShare);
  let expatIndex = 0;
  let recentLeft = Math.min(needed, Math.max(RECENT_JOINERS_MIN, Math.round(needed * RECENT_JOINER_SHARE)));
  for (const [index, slot] of slots.entries()) {
    const entity = entityOfSlot[index % entityOfSlot.length]!;
    const hostCountry = entity.country;
    const isExpat = expatIndex < expatCount && unit(tenant.slug, batchId, index, "expat") < Math.max(options.expatShare * 1.6, expatCount / needed) && slot.level > 0;
    const homeChoices = options.countries.filter((c) => c !== hostCountry);
    const homeCountry = isExpat ? pick(homeChoices.length ? homeChoices : ["in"], tenant.slug, batchId, index, "home") : hostCountry;
    const nameCountry = options.countries.includes(homeCountry) ? homeCountry : options.countries[0]!;
    const gender = picker.gender(index, options.genderRatio);
    const name = picker.next(index, nameCountry, gender);
    const payrollCurrency = options.multiCurrency.enabled && options.multiCurrency.assignment === "employee" && options.multiCurrency.currencies.length
      && unit(batchId, index, "currency") > OWN_CURRENCY_SHARE ? pick(options.multiCurrency.currencies, batchId, index, "cur") : entity.currency;
    const [min, max] = LEVEL_PAY_INR_MINOR[slot.level]!;
    const basicMinor = Math.round(between(min, max, tenant.slug, batchId, index, "pay") / (await rate(payrollCurrency)) / 100) * 100;
    const span = Math.max(1, (to.getTime() - from.getTime()) / DAY);
    const startShare = slot.level === 0 ? unit(batchId, index, "join") * FIRST_JOINED_SHARE : unit(batchId, index, "join");
    const recent = recentLeft > 0 && slot.level >= LEVEL_SHARE.length - 2;
    if (recent) recentLeft -= 1;
    const joining = recent ? iso(new Date(today.getTime() - between(1, RECENT_WINDOW_DAYS, batchId, index, "recent") * DAY))
      : iso(new Date(from.getTime() + Math.floor(startShare * span) * DAY));
    const id = randomUUID();
    const employeeCode = code(codeOffset + index);
    const designation = slot.department.designations[slot.level] ?? slot.department.designations[slot.department.designations.length - 1]!;
    const managerId = slot.level === 0 ? top?.id ?? null : leadByDepartment.get(slot.department.code) ?? top?.id ?? null;
    if (slot.level === 0 && !leadByDepartment.has(slot.department.code)) leadByDepartment.set(slot.department.code, id);
    const pack = packFor(nameCountry);
    const phone = `${pack.phone.prefix} ${String(between(10 ** (pack.phone.digits - 1), 10 ** pack.phone.digits - 1, batchId, index, "phone"))}`;
    let visaExpiry: string | null = null; let permitExpiry: string | null = null; let visaIssue: string | null = null;
    if (isExpat) {
      const offset = EXPIRY_OFFSETS[expatIndex % EXPIRY_OFFSETS.length]!;
      visaExpiry = iso(new Date(today.getTime() + offset * DAY));
      permitExpiry = iso(new Date(today.getTime() + (offset + 3) * DAY));
      visaIssue = iso(new Date(Math.min(new Date(`${joining}T00:00:00Z`).getTime(), today.getTime() - 400 * DAY)));
      expatIndex += 1;
    }
    const split = isExpat && unit(batchId, index, "split") < options.multiCurrency.splitPayShare
      ? { basis: "net_pay", legs: [{ currency: payrollCurrency, percent: SPLIT_LEGS[0] }, { currency: packFor(homeCountry).currency, percent: SPLIT_LEGS[1] }] } : undefined;
    const person = await one<{ id: string }>(db, `insert into people (tenant_id, attributes) values ($1, $2::jsonb) returning id`,
      [tenant.id, JSON.stringify({ fullName: `${name.first} ${name.last}`, ...demoTag(batchId) })]);
    await exec(db, `insert into employees (id, tenant_id, person_id, employee_code, first_name, last_name, work_email, designation, designation_level, department, location,
        category, manager_employee_id, joining_date, status, basic_salary_minor, currency, metadata, legal_entity_id, base_currency, payroll_currency,
        is_expatriate, home_country, host_country, tax_residency_country, sponsor_entity_id, visa_type, visa_issuing_country, visa_issue_date, visa_expiry_date,
        visa_entry_type, work_permit_number, work_permit_expiry_date, date_of_birth, probation_end_date, emergency_contact_phone)
      values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'regular', $12, $13::date, 'active', $14, $15::text, $16::jsonb, $17, $18, $15::text,
        $19, $20, $21::text, $21::text, $22, $23, $24, $25::date, $26::date, $27, $28, $29::date, $30::date, ($13::date + 180), $31)`,
      [id, tenant.id, person!.id, employeeCode, name.first, name.last,
        `${name.first}.${name.last}.${employeeCode}`.toLowerCase().normalize("NFD").replace(/[^a-z0-9.]/g, "") + `@${options.emailDomain ?? "demo.invalid"}`,
        designation, LEVEL_SHARE.length - slot.level, slot.department.code, locationFor(entity), managerId, joining, basicMinor, payrollCurrency,
        JSON.stringify({ ...demoTag(batchId), grade: gradeFor(slot.level), gender, fullName: `${name.first} ${name.last}`, firstName: name.first, lastName: name.last,
          nationality: homeCountry.toUpperCase(), region: name.region, phone, Entity: entity.code, ...(split ? { paySplit: split } : {}) }),
        entity.id, entity.currency, isExpat, isExpat ? homeCountry.toUpperCase() : null, isExpat ? hostCountry.toUpperCase() : null,
        isExpat ? entity.id : null, isExpat ? "Employment" : null, isExpat ? hostCountry.toUpperCase() : null, visaIssue, visaExpiry, isExpat ? "MULTIPLE" : null,
        isExpat ? `WP-${employeeCode}` : null, permitExpiry,
        iso(new Date(Date.UTC(1965 + between(0, 37, batchId, index, "dob"), between(0, 11, batchId, index, "m"), between(1, 28, batchId, index, "d")))), phone]);
    created.push({ id, code: employeeCode, first: name.first, last: name.last, department: slot.department.code, departmentName: slot.department.name, designation, level: slot.level,
      entity, location: locationFor(entity), currency: payrollCurrency, basicMinor, joining, expat: isExpat, homeCountry, hostCountry, visaExpiry, permitExpiry });
  }
  report.sample = created.filter((_, i) => i % Math.max(1, Math.floor(created.length / 10)) === 0).slice(0, 10)
    .map<SampleRow>((e) => ({ name: `${e.first} ${e.last}`, department: e.departmentName, entity: e.entity.name, currency: e.currency, expat: e.expat }));
  return created;
}

/** Headcount and monthly basic payroll per payroll currency, converted to the group currency. */
export async function currencySummary(db: Db, tenant: TenantRow, options: DemoOptions): Promise<CurrencyRow[]> {
  const groups = await rows<{ currency: string; headcount: number; total: string }>(db, `select coalesce(payroll_currency, currency) currency, count(*)::int headcount,
      coalesce(sum(basic_salary_minor), 0)::text total from employees where tenant_id = $1 and status = 'active' group by 1`, [tenant.id]);
  const result: CurrencyRow[] = [];
  for (const g of groups) {
    const rate = await fxRate(db, tenant.id, g.currency, tenant.currency, options);
    result.push({ currency: g.currency, headcount: g.headcount, monthlyPayrollMinor: Number(g.total), groupCurrencyMinor: Math.round(Number(g.total) * rate) });
  }
  return result;
}

/** Only same-origin image paths or HTTPS URLs are stored (the header drops anything else). */
export function acceptableLogo(value: string): boolean {
  if (/^\/images\/[\w./-]+\.(png|svg|webp)$/i.test(value)) return !value.includes("..");
  try { return new URL(value).protocol === "https:"; } catch { return false; }
}

export async function applyLogo(db: Db, tenantId: string, logo: string, report: ReportBuilder): Promise<void> {
  if (!acceptableLogo(logo)) { report.warnings.push("Logo not applied: only an https URL or an /images/ path is accepted."); return; }
  const n = await exec(db, `update tenant_settings set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{branding}',
      coalesce(settings->'branding', '{}'::jsonb) || jsonb_build_object('logoLight', $2::text, 'logoDark', $2::text)), updated_at = now() where tenant_id = $1`, [tenantId, logo]);
  if (!n) report.warnings.push("Logo not applied: the tenant has no settings row.");
}
