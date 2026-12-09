/**
 * Travel-on-duty and expense-claim desk data for every tenant: the tenant's expense policy (category limits,
 * receipt threshold, advance ceiling) and trips and itemised claims spread across the real chain states
 * (draft → submitted → manager approved → approved → advance paid / reimbursed, plus returned and rejected),
 * with manager and finance approval stamps from two different people (INV-SEC-02).
 *
 *   npx tsx scripts/demo/seed-travel-expense.ts            # dry run (rolled back)
 *   npx tsx scripts/demo/seed-travel-expense.ts --apply    # commit
 *
 * - Idempotent: the policy is written only when the tenant has none; records are written only when the tenant
 *   has no records from this seed set (`data.seedSet`).
 * - States that would need a payroll input (`payroll_scheduled`, `settled`) are not seeded directly: finance
 *   reaches them through the desk, which posts the payroll input in the same transaction.
 * - Amounts are in the employee's entity currency, converted with the currency's own minor-unit exponent.
 * All values are fictitious. Reads MIGRATION_DATABASE_URL from the environment only.
 */
import { createHash } from "node:crypto";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";
import { majorToMinor, sumMinor } from "../../src/lib/travel-expense/money";
import { POLICY_SETTINGS_KEY } from "../../src/lib/travel-expense/policy";
import { DESK_RESOURCE } from "../../src/lib/travel-expense/workflow";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const APPLY = process.argv.includes("--apply");
const SEED_SET = "travel-expense-desk";
const DAY = 86_400_000;
const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
const iso = (offsetDays: number) => new Date(today.getTime() + offsetDays * DAY).toISOString().slice(0, 10);
const at = (offsetDays: number, hour = 10) => new Date(today.getTime() + offsetDays * DAY + hour * 3_600_000).toISOString();
const unit = (...parts: Array<string | number>) => createHash("sha256").update(parts.join("|")).digest().readUInt32BE(0) / 0x1_0000_0000;
const pick = <T,>(items: readonly T[], ...seed: Array<string | number>): T => items[Math.floor(unit(...seed) * items.length) % items.length]!;

/** Policy in major units of the tenant currency; converted per currency exponent before storing. */
const POLICY_MAJOR = {
  categoryLimits: { accommodation: "6000", meal: "1500", transport: "2500", travel: "15000", fuel_conveyance: "3000", telephone_internet: "1500", other: "2000" },
  receiptRequiredAbove: "5000",
  advanceMaxPercent: 75,
};

type Person = { employeeId: string; membershipId: string; name: string; managerEmployeeId: string | null; currency: string | null };
type Line = { expenseDate: string; category: string; amount: string; description: string; vendor: string; billNumber: string; justification?: string };
type TripPlan = {
  status: string; requestType: string; purpose: string; origin: string; destination: string; startIn: number; days: number; transport: string;
  accommodation?: string; estimate: string; advance: string; ageDays: number; returnNote?: string; claims?: Array<{ status: string; title: string; lines: Line[] }>;
};

const TRIPS: TripPlan[] = [
  { status: "draft", requestType: "business_travel", purpose: "Vendor audit at the Pune plant", origin: "Mumbai", destination: "Pune", startIn: 18, days: 2, transport: "road", estimate: "9500", advance: "0", ageDays: 1 },
  { status: "submitted", requestType: "business_travel", purpose: "Quarterly sales review with the north region", origin: "Bengaluru", destination: "New Delhi", startIn: 12, days: 3, transport: "air", accommodation: "Hotel near the regional office, 2 nights", estimate: "42000", advance: "20000", ageDays: 2 },
  { status: "submitted", requestType: "field_visit", purpose: "Customer site survey for the cold-storage project", origin: "Chennai", destination: "Coimbatore", startIn: 6, days: 2, transport: "rail", estimate: "14000", advance: "8000", ageDays: 1 },
  { status: "manager_approved", requestType: "business_travel", purpose: "Statutory audit support at the Kolkata entity", origin: "Hyderabad", destination: "Kolkata", startIn: 9, days: 4, transport: "air", accommodation: "Company guest house", estimate: "38000", advance: "25000", ageDays: 4 },
  { status: "approved", requestType: "local_duty", purpose: "Bank documentation for the payroll account", origin: "Head office", destination: "City branch", startIn: 2, days: 1, transport: "company_vehicle", estimate: "1800", advance: "0", ageDays: 6 },
  {
    status: "advance_paid", requestType: "business_travel", purpose: "Plant commissioning at the Ahmedabad unit", origin: "Mumbai", destination: "Ahmedabad", startIn: -9, days: 4, transport: "rail",
    accommodation: "Hotel near the plant, 3 nights", estimate: "36000", advance: "20000", ageDays: 20,
    claims: [
      { status: "approved", title: "Ahmedabad commissioning: stay and meals", lines: [
        { expenseDate: iso(-9), category: "accommodation", amount: "4800", description: "Hotel, night 1", vendor: "Lemon Tree Hotels", billNumber: "LT-AMD-20418" },
        { expenseDate: iso(-8), category: "accommodation", amount: "4800", description: "Hotel, night 2", vendor: "Lemon Tree Hotels", billNumber: "LT-AMD-20419" },
        { expenseDate: iso(-7), category: "accommodation", amount: "4800", description: "Hotel, night 3", vendor: "Lemon Tree Hotels", billNumber: "LT-AMD-20420" },
        { expenseDate: iso(-8), category: "meal", amount: "1250", description: "Working dinner with the commissioning crew", vendor: "Agashiye", billNumber: "AG-55102" },
      ] },
      { status: "submitted", title: "Ahmedabad commissioning: rail and local travel", lines: [
        { expenseDate: iso(-9), category: "travel", amount: "2850", description: "Rail fare, Mumbai to Ahmedabad", vendor: "IRCTC", billNumber: "PNR-8421937710" },
        { expenseDate: iso(-6), category: "travel", amount: "2850", description: "Rail fare, Ahmedabad to Mumbai", vendor: "IRCTC", billNumber: "PNR-8421937844" },
        { expenseDate: iso(-8), category: "transport", amount: "640", description: "Taxi between the hotel and the plant", vendor: "Ola Corporate", billNumber: "OLA-CRN-77310" },
      ] },
    ],
  },
  { status: "returned", requestType: "business_travel", purpose: "Training-of-trainers workshop", origin: "Pune", destination: "Goa", startIn: 21, days: 3, transport: "air", estimate: "48000", advance: "40000", ageDays: 5, returnNote: "Advance is above the policy ceiling; please revise the estimate or the advance." },
  { status: "rejected", requestType: "business_travel", purpose: "Industry conference attendance", origin: "Kochi", destination: "Singapore", startIn: 30, days: 4, transport: "air", estimate: "185000", advance: "0", ageDays: 8, returnNote: "Overseas travel is not budgeted this quarter." },
];

const CLAIMS: Array<{ status: string; title: string; ageDays: number; via?: "direct"; note?: string; lines: Line[] }> = [
  { status: "draft", title: "Client meeting conveyance", ageDays: 1, lines: [
    { expenseDate: iso(-2), category: "fuel_conveyance", amount: "420", description: "Own vehicle, 60 km to the client office and back", vendor: "Indian Oil", billNumber: "IOC-73311" },
  ] },
  { status: "submitted", title: "Monthly mobile and internet", ageDays: 2, lines: [
    { expenseDate: iso(-5), category: "telephone_internet", amount: "799", description: "Mobile postpaid plan", vendor: "Airtel", billNumber: "AIR-INV-990211" },
    { expenseDate: iso(-5), category: "telephone_internet", amount: "1179", description: "Home broadband for remote on-call", vendor: "ACT Fibernet", billNumber: "ACT-55418230" },
  ] },
  { status: "submitted", title: "Late-night release support meals", ageDays: 1, lines: [
    { expenseDate: iso(-3), category: "meal", amount: "1850", description: "Team dinner during the production release", vendor: "Swiggy", billNumber: "SWG-4410982",
      justification: "Release ran past midnight; dinner for four engineers on call." },
  ] },
  { status: "manager_approved", title: "Certification exam fee", ageDays: 5, lines: [
    { expenseDate: iso(-10), category: "professional_development", amount: "1500", description: "Cloud practitioner exam voucher", vendor: "Pearson VUE", billNumber: "PV-2207731" },
  ] },
  { status: "approved", title: "Customer workshop materials", ageDays: 7, lines: [
    { expenseDate: iso(-12), category: "other", amount: "1260", description: "Printing of workshop handouts", vendor: "Print Express", billNumber: "PE-30981" },
    { expenseDate: iso(-12), category: "transport", amount: "380", description: "Courier of materials to the venue", vendor: "Blue Dart", billNumber: "BD-77120345" },
  ] },
  { status: "reimbursed", title: "Medical check-up before the site posting", ageDays: 25, via: "direct", lines: [
    { expenseDate: iso(-28), category: "medical", amount: "2400", description: "Pre-posting health check-up", vendor: "Apollo Clinic", billNumber: "APL-118230" },
  ] },
  { status: "returned", title: "Books for the analytics guild", ageDays: 4, note: "Please attach the invoice for the second book.", lines: [
    { expenseDate: iso(-8), category: "books_and_periodicals", amount: "699", description: "Statistics reference book", vendor: "Amazon", billNumber: "AMZ-402-7712" },
    { expenseDate: iso(-8), category: "books_and_periodicals", amount: "549", description: "Data visualisation handbook", vendor: "Amazon", billNumber: "AMZ-402-7713" },
  ] },
  { status: "rejected", title: "Personal travel upgrade", ageDays: 9, note: "Seat upgrades are not reimbursable.", lines: [
    { expenseDate: iso(-14), category: "travel", amount: "3200", description: "Business-class upgrade", vendor: "Indigo Airlines", billNumber: "6E-UPG-55810" },
  ] },
];

const MANAGER_STAGE = new Set(["manager_approved", "approved", "advance_paid", "payroll_scheduled", "reimbursed"]);
const FINANCE_STAGE = new Set(["approved", "advance_paid", "payroll_scheduled", "reimbursed"]);

function minor(amount: string, currency: string): number {
  const value = majorToMinor(amount, currency);
  if (value === null) throw new Error(`Amount ${amount} is not representable in ${currency}.`);
  return value;
}

async function loadPeople(client: PoolClient, tenantId: string): Promise<{ pairs: Array<{ requester: Person; manager: Person }>; finance: Person[] }> {
  const rows = (await client.query<{ employee_id: string; membership_id: string; name: string; manager_employee_id: string | null; currency: string | null; role: string | null }>(`
    select e.id as employee_id, m.id as membership_id, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as name,
           e.manager_employee_id, coalesce(le.currency_code, e.currency) as currency, m.role
    from employees e
    join memberships m on m.tenant_id = e.tenant_id and m.employee_id = e.id and m.status = 'active'
    left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
    where e.tenant_id = $1 and coalesce(e.status, 'active') = 'active'
    order by e.employee_code`, [tenantId])).rows;
  const byEmployee = new Map(rows.map((row) => [row.employee_id, row]));
  const person = (row: (typeof rows)[number]): Person => ({ employeeId: row.employee_id, membershipId: row.membership_id, name: row.name, managerEmployeeId: row.manager_employee_id, currency: row.currency });
  const pairs = rows
    .filter((row) => row.manager_employee_id && byEmployee.has(row.manager_employee_id) && row.currency)
    .map((row) => ({ requester: person(row), manager: person(byEmployee.get(row.manager_employee_id!)!) }));
  const financeRank = (role: string | null) => (/(payroll|finance)/i.test(role ?? "") ? 0 : /admin/i.test(role ?? "") ? 1 : 2);
  const finance = rows.filter((row) => financeRank(row.role) < 2).sort((a, b) => financeRank(a.role) - financeRank(b.role)).map(person);
  return { pairs, finance };
}

async function seedPolicy(client: PoolClient, tenantId: string): Promise<string> {
  const row = (await client.query<{ currency: string; has: boolean }>(`select currency, (settings ? $2) as has from tenant_settings where tenant_id = $1`, [tenantId, POLICY_SETTINGS_KEY])).rows[0];
  if (!row) return "policy skipped (no tenant settings)";
  if (row.has) return "policy kept";
  const policy = {
    currency: row.currency,
    categoryLimitsMinor: Object.fromEntries(Object.entries(POLICY_MAJOR.categoryLimits).map(([category, amount]) => [category, minor(amount, row.currency)])),
    limitEnforcement: "flag",
    receiptRequiredAboveMinor: minor(POLICY_MAJOR.receiptRequiredAbove, row.currency),
    advanceMaxPercent: POLICY_MAJOR.advanceMaxPercent,
  };
  await client.query(`update tenant_settings set settings = jsonb_set(settings, array[$2::text], $3::jsonb, true), updated_at = now() where tenant_id = $1`, [tenantId, POLICY_SETTINGS_KEY, JSON.stringify(policy)]);
  return "policy written";
}

function approvalsFor(status: string, manager: Person, finance: Person | null, decidedAt: (step: number) => string) {
  const approvals: Record<string, unknown> = {};
  if (MANAGER_STAGE.has(status)) approvals.manager = { membershipId: manager.membershipId, byName: manager.name, at: decidedAt(1), comment: null, actingAs: "manager" };
  if (FINANCE_STAGE.has(status) && finance) approvals.finance = { membershipId: finance.membershipId, byName: finance.name, at: decidedAt(2), comment: null, actingAs: "finance" };
  return approvals;
}

async function insert(client: PoolClient, tenantId: string, resource: string, requester: Person, status: string, data: Record<string, unknown>, createdAt: string, parentId: string | null): Promise<string> {
  const result = await client.query<{ id: string }>(`
    insert into hrms_operation_records (tenant_id, resource, employee_id, parent_id, status, data, created_by_membership_id, created_at, updated_at)
    values ($1, $2, $3, $4, $5, $6, $7, $8, now()) returning id`,
  [tenantId, resource, requester.employeeId, parentId, status, JSON.stringify({ ...data, seedSet: SEED_SET }), requester.membershipId, createdAt]);
  return result.rows[0]!.id;
}

function claimData(requester: Person, title: string, lines: Line[], currency: string, travelId: string | null) {
  const stored = lines.map((line) => ({
    expenseDate: line.expenseDate, category: line.category, amountMinor: minor(line.amount, currency), description: line.description,
    vendor: line.vendor, billNumber: line.billNumber, ...(line.justification ? { justification: line.justification } : {}),
  }));
  const largest = stored.reduce((best, line) => (line.amountMinor > best.amountMinor ? line : best), stored[0]!);
  return {
    employeeId: requester.employeeId, ...(travelId ? { travelId } : {}), title, description: title,
    expenseDate: stored.map((line) => line.expenseDate).sort()[0], category: largest.category, amountMinor: sumMinor(stored.map((line) => line.amountMinor)),
    currency, lines: stored, billNumber: stored[0]!.billNumber, vendor: stored[0]!.vendor,
  };
}

async function seedTenant(pool: Pool, tenant: { id: string; slug: string }): Promise<string[]> {
  const client = await pool.connect();
  const log: string[] = [];
  try {
    await client.query("begin");
    log.push(await seedPolicy(client, tenant.id));
    const seeded = await client.query(`select 1 from hrms_operation_records where tenant_id = $1 and resource = any($2) and data->>'seedSet' = $3 limit 1`, [tenant.id, Object.values(DESK_RESOURCE), SEED_SET]);
    if (seeded.rowCount) { log.push("desk records kept"); await client.query(APPLY ? "commit" : "rollback"); return log; }
    const { pairs, finance } = await loadPeople(client, tenant.id);
    if (pairs.length === 0) { log.push("no employee with a reporting manager and an entity currency"); await client.query(APPLY ? "commit" : "rollback"); return log; }
    const financeFor = (requester: Person, manager: Person) => finance.find((candidate) => candidate.membershipId !== requester.membershipId && candidate.membershipId !== manager.membershipId) ?? null;
    let trips = 0;
    let claims = 0;

    for (const [index, plan] of TRIPS.entries()) {
      const { requester, manager } = pairs[(index * 5) % pairs.length]!;
      const approver = financeFor(requester, manager);
      // Without a distinct finance approver the chain cannot pass finance: keep such trips before that stage.
      const status = FINANCE_STAGE.has(plan.status) && !approver ? "manager_approved" : plan.status;
      const currency = requester.currency!;
      const decidedAt = (step: number) => at(-plan.ageDays + step);
      const data: Record<string, unknown> = {
        employeeId: requester.employeeId, requestType: plan.requestType, purpose: plan.purpose, origin: plan.origin, destination: plan.destination,
        startDate: iso(plan.startIn), endDate: iso(plan.startIn + plan.days - 1), transport: plan.transport,
        estimatedCostMinor: minor(plan.estimate, currency), advanceMinor: minor(plan.advance, currency),
        contactPhone: `+91 98${String(Math.floor(unit(tenant.slug, index, "phone") * 1e8)).padStart(8, "0")}`, currency,
        ...(plan.accommodation ? { accommodation: plan.accommodation } : {}),
        approvals: approvalsFor(status, manager, approver, decidedAt),
      };
      if (status === "returned" && plan.returnNote) data.lastReturn = { membershipId: manager.membershipId, byName: manager.name, at: decidedAt(1), comment: plan.returnNote, actingAs: "manager" };
      if (status === "rejected" && plan.returnNote) data.rejection = { membershipId: manager.membershipId, byName: manager.name, at: decidedAt(1), comment: plan.returnNote, actingAs: "manager" };
      if (status === "advance_paid" && approver) {
        data.advance = { paidMinor: minor(plan.advance, currency), paymentReference: `NEFT-${pick(["HDFC", "ICIC", "SBIN", "UTIB"], tenant.slug, index)}${String(Math.floor(unit(tenant.slug, index, "utr") * 1e9)).padStart(9, "0")}`, paidAt: decidedAt(3), paidByMembershipId: approver.membershipId };
      }
      const tripId = await insert(client, tenant.id, DESK_RESOURCE.travel, requester, status, data, at(-plan.ageDays), null);
      trips += 1;
      for (const [claimIndex, claim] of (status === "advance_paid" ? plan.claims ?? [] : []).entries()) {
        const claimDecided = (step: number) => at(-plan.ageDays + plan.days + 4 + claimIndex + step);
        await insert(client, tenant.id, DESK_RESOURCE.claim, requester, claim.status, {
          ...claimData(requester, claim.title, claim.lines, currency, tripId),
          approvals: approvalsFor(claim.status, manager, approver, claimDecided),
          ...(FINANCE_STAGE.has(claim.status) ? { approvedAmountMinor: sumMinor(claim.lines.map((line) => minor(line.amount, currency))) } : {}),
        }, at(-plan.ageDays + plan.days + 3 + claimIndex), tripId);
        claims += 1;
      }
    }

    for (const [index, plan] of CLAIMS.entries()) {
      const { requester, manager } = pairs[(index * 3 + 1) % pairs.length]!;
      const approver = financeFor(requester, manager);
      const status = FINANCE_STAGE.has(plan.status) && !approver ? "manager_approved" : plan.status;
      const currency = requester.currency!;
      const decidedAt = (step: number) => at(-plan.ageDays + step);
      const base = claimData(requester, plan.title, plan.lines, currency, null);
      const data: Record<string, unknown> = { ...base, approvals: approvalsFor(status, manager, approver, decidedAt) };
      if (FINANCE_STAGE.has(status)) data.approvedAmountMinor = base.amountMinor;
      if (status === "reimbursed") data.payment = { reference: `NEFT-${String(Math.floor(unit(tenant.slug, index, "pay") * 1e9)).padStart(9, "0")}`, paidAt: decidedAt(4), via: plan.via ?? "direct" };
      if (status === "returned" && plan.note) data.lastReturn = { membershipId: manager.membershipId, byName: manager.name, at: decidedAt(1), comment: plan.note, actingAs: "manager" };
      if (status === "rejected" && plan.note) data.rejection = { membershipId: manager.membershipId, byName: manager.name, at: decidedAt(1), comment: plan.note, actingAs: "manager" };
      await insert(client, tenant.id, DESK_RESOURCE.claim, requester, status, data, at(-plan.ageDays), null);
      claims += 1;
    }
    log.push(`travel: ${trips}`, `expense claims: ${claims}`);
    await client.query(APPLY ? "commit" : "rollback");
    return log;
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
  const pool = new Pool({ connectionString: url, max: 4 });
  try {
    const tenants = (await pool.query<{ id: string; slug: string }>(`select t.id, t.slug from tenants t where exists (select 1 from employees e where e.tenant_id = t.id) order by t.slug`)).rows;
    for (const tenant of tenants) console.info(`${tenant.slug}: ${(await seedTenant(pool, tenant)).join("; ")}`);
    console.info(APPLY ? "Committed." : "Dry run — rolled back. Pass --apply to commit.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Travel and expense seeding failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
