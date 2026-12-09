/**
 * Operational records (helpdesk, travel, expenses, timesheets, assets, rosters, mobility, F&F proposals, GL
 * mappings, tax declarations, shifts, project tasks, statutory holidays and filings) for every tenant, generated
 * from the operational catalog's own field definitions so each record passes the same shape the API enforces.
 *
 *   npx tsx scripts/demo/seed-operational-records.ts            # dry run (rolled back)
 *   npx tsx scripts/demo/seed-operational-records.ts --apply    # commit
 *
 * - Replaces the placeholder rows named "Resource N" that an earlier generic filler wrote (they belong to no
 *   resource the app knows, so no screen could show them).
 * - Idempotent: a resource that already has records for a tenant is left alone.
 * - Records span the resource's real states (draft, submitted, approved, returned …) so queues, approval inboxes
 *   and registers all have something to act on; requests are raised by employees, never by the reviewer.
 * - Then weekly timesheets and field visits for the Time tracking screens (./time-tracking-seed.ts).
 * All values are fictitious. Reads MIGRATION_DATABASE_URL from the environment only.
 */
import { createHash } from "node:crypto";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";
import { operationalResources, type OperationalResource } from "../../src/lib/operational-catalog";
import type { Field } from "../../src/lib/workflow-catalog";
import { seedTimeTracking } from "./time-tracking-seed";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const APPLY = process.argv.includes("--apply");
const PER_RESOURCE = 10;
const DAY = 86_400_000;
const today = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
const iso = (offsetDays: number) => new Date(today.getTime() + offsetDays * DAY).toISOString().slice(0, 10);
const unit = (...parts: Array<string | number>) => createHash("sha256").update(parts.join("|")).digest().readUInt32BE(0) / 0x1_0000_0000;
const between = (min: number, max: number, ...seed: Array<string | number>) => Math.round(min + unit(...seed) * (max - min));
const pick = <T,>(items: readonly T[], ...seed: Array<string | number>): T => items[between(0, items.length - 1, ...seed)]!;

/** Readable text per field name (domain vocabulary, not lorem ipsum). */
const VOCAB: Record<string, string[]> = {
  subject: ["Payslip shows wrong HRA", "Request experience letter", "Unable to apply comp-off", "Update bank account", "Form 16 not received", "Shift change request", "Medical insurance card missing", "Attendance not marked for Monday"],
  description: ["Please review and update at the earliest.", "Raised after discussion with my manager.", "Supporting details attached for verification.", "Needed before the month-end payroll cut-off."],
  subCategory: ["Payroll", "Attendance", "Documents", "Benefits"],
  purpose: ["Customer plant audit", "Vendor quality review", "Trade fair participation", "Training at head office", "Commissioning support"],
  origin: ["Pune", "Bengaluru", "Chennai", "Hyderabad"], destination: ["Mumbai", "Delhi", "Ahmedabad", "Coimbatore", "Dubai"],
  accommodation: ["Company guest house", "Partner hotel", "Client-provided"],
  vendor: ["Indigo Airlines", "Taj Hotels", "Ola Corporate", "IRCTC", "Lemon Tree Hotels"],
  task: ["Line balancing study", "Payroll reconciliation", "Supplier onboarding", "Safety audit follow-up", "Training content review"],
  notes: ["Reviewed with the team lead.", "Carry over to next week.", "Client sign-off pending."],
  role: ["Process engineer", "Quality lead", "Analyst", "Coordinator"],
  targetRole: ["Senior Process Engineer", "Quality Lead", "Plant Supervisor", "HR Business Partner"],
  motivation: ["Wants exposure to plant operations.", "Growth path to a lead role.", "Relocation for family reasons."],
  developmentPlan: ["Shadow current role holder for 4 weeks, then hand-over.", "Complete lean certification within 90 days."],
  name: ["Laptop — Dell Latitude 5440", "Safety helmet kit", "Access card", "Mobile phone — Samsung A55", "Forklift licence kit"],
  shiftCode: ["GEN", "A", "B", "C"], site: ["Chakan Works", "Peenya Works", "Oragadam Works", "Medchal Works"],
  orgUnit: ["Assembly", "Machining", "Quality Assurance", "Maintenance"],
  title: ["Prepare monthly MIS", "Close audit observations", "Update SOP for line 3", "Vendor scorecard refresh"],
  formCode: ["Form 12", "Form 25", "ECR", "Form 5A", "PT-RET"], act: ["Factories Act, 1948", "EPF & MP Act, 1952", "ESI Act, 1948", "Maharashtra PT Act"],
  authority: ["Directorate of Industrial Safety", "EPFO", "ESIC", "Profession Tax Office"], owner: ["Compliance team", "Payroll team", "Plant HR"],
  financialYear: ["2026-27"], landlordName: ["R. K. Properties", "S. Kulkarni"], lenderName: ["HDFC Ltd", "SBI Home Loans"],
  entityCode: ["LE-01"], componentCode: ["BASIC", "HRA", "SPECIAL", "PF_EMPLOYER", "PT"],
  debitAccountCode: ["5001", "5002", "5003"], creditAccountCode: ["2101", "2102", "2103"],
};

type Ctx = { client: PoolClient; tenantId: string; employees: Array<{ id: string; name: string }>; memberships: Map<string, string>; fallbackMembership: string;
  refs: Record<string, string[]> };

function valueFor(field: Field, resource: string, index: number, ctx: Ctx, employeeId: string): unknown {
  const name = field.name ?? "";
  const seed = [resource, index, name];
  if (field.default !== undefined && unit(...seed, "d") < 0.5) return field.default;
  if (name === "employeeId" || name === "assigneeEmployeeId") return employeeId;
  if (field.format === "uuid") {
    const pool = ctx.refs[name];
    if (pool?.length) return pick(pool, ...seed);
    return field.optional ? undefined : null;
  }
  if (field.kind === "select" && field.options?.length) return pick(field.options, ...seed);
  if (field.kind === "boolean") return unit(...seed) < 0.5;
  if (field.kind === "array") return field.default ?? (field.item?.options?.length ? [pick(field.item.options, ...seed)] : field.item?.kind === "text" ? ["cost_center"] : []);
  if (field.kind === "number") {
    const max = field.max ?? 100;
    if (/Percent|pct/i.test(name)) return between(20, 100, ...seed);
    if (/minutes/i.test(name)) return Math.min(max, between(30, 480, ...seed));
    if (/Minor$/.test(name)) return Math.min(max, between(5, 900, ...seed) * 10_000);
    if (/multiplier/i.test(name)) return 2;
    return Math.min(max, between(1, Math.min(max, 60), ...seed));
  }
  if (field.format === "date") {
    if (/end|to$|until|return/i.test(name)) return iso(between(5, 40, ...seed));
    if (/due/i.test(name)) return iso(between(-5, 30, ...seed));
    return iso(-between(1, 45, ...seed));
  }
  if (/time$|Start$|End$/i.test(name) && field.kind === "text") return pick(["06:00", "09:00", "14:00", "22:00"], ...seed);
  if (/Tag$|serial|number|reference|code$/i.test(name) && !VOCAB[name]) return `${name.replace(/[a-z]/g, "").toUpperCase() || "REF"}-${between(1000, 9999, ...seed)}`;
  if (/pan$/i.test(name)) return "ABCPK1234D";
  if (/phone/i.test(name)) return `+91 98${between(10_000_000, 99_999_999, ...seed)}`;
  if (/currency/i.test(name)) return "INR";
  if (/gstin/i.test(name)) return "27ABCDE1234F1Z5";
  if (/period/i.test(name)) return iso(-30).slice(0, 7);
  if (/location|Location$/.test(name)) return pick(VOCAB.site!, ...seed);
  if (/department/i.test(name)) return pick(VOCAB.orgUnit!, ...seed);
  if (/address/i.test(name)) return "12, MG Road, Pune";
  const vocabulary = VOCAB[name];
  if (vocabulary) return pick(vocabulary, ...seed);
  return field.optional ? undefined : `${name.replace(/([A-Z])/g, " $1").replace(/^./, (c) => c.toUpperCase())} ${index + 1}`;
}

/** The resource's reachable states, weighted toward ones that need a decision. */
function statesFor(resource: OperationalResource): string[] {
  const targets = [...new Set(Object.values(resource.transitions).map((transition) => transition.to).filter((state) => state !== "same"))];
  const approvable = [...new Set(Object.values(resource.transitions).filter((transition) => transition.approval).flatMap((transition) => transition.from))];
  return [resource.initial, ...approvable, ...approvable, ...targets].filter(Boolean);
}

async function seedTenant(pool: Pool, tenant: { id: string; slug: string }): Promise<string[]> {
  const client = await pool.connect();
  const log: string[] = [];
  try {
    await client.query("begin");
    const employees = (await client.query<{ id: string; name: string }>(`select id, first_name || ' ' || last_name as name from employees where tenant_id = $1 and coalesce(status, 'active') = 'active' order by employee_code`, [tenant.id])).rows;
    if (employees.length === 0) { await client.query("rollback"); return ["no active employees"]; }
    const memberships = new Map((await client.query<{ employee_id: string; id: string }>(`select employee_id, id from memberships where tenant_id = $1 and employee_id is not null and status = 'active'`, [tenant.id])).rows.map((row) => [row.employee_id, row.id]));
    const fallback = (await client.query<{ id: string }>(`select id from memberships where tenant_id = $1 and role = 'employee' order by created_at limit 1`, [tenant.id])).rows[0]?.id
      ?? (await client.query<{ id: string }>(`select id from memberships where tenant_id = $1 order by created_at limit 1`, [tenant.id])).rows[0]?.id;
    if (!fallback) { await client.query("rollback"); return ["no memberships"]; }
    const ids = async (sql: string) => (await client.query<{ id: string }>(sql, [tenant.id])).rows.map((row) => row.id);
    const refs: Record<string, string[]> = {
      legalEntityId: await ids(`select id::text id from legal_entities where tenant_id = $1`),
      offboardingCaseId: await ids(`select id::text id from offboarding_cases where tenant_id = $1`),
      payrollRunId: await ids(`select id::text id from payroll_runs where tenant_id = $1`),
      calendarId: await ids(`select id::text id from holiday_calendars where tenant_id = $1`),
      locationId: await ids(`select id::text id from locations where tenant_id = $1`),
      generatedFormId: await ids(`select id::text id from generated_letters where tenant_id = $1`),
      receiptDocumentId: await ids(`select id::text id from documents where tenant_id = $1`),
      proofDocumentId: await ids(`select id::text id from documents where tenant_id = $1`),
    };
    const ctx: Ctx = { client, tenantId: tenant.id, employees, memberships, fallbackMembership: fallback, refs };

    // Their event rows are placeholders too (written by the same generic filler), so they go with them.
    await client.query(`delete from hrms_operation_events where tenant_id = $1 and record_id in (select id from hrms_operation_records where tenant_id = $1 and resource ~ '^Resource [0-9]+$')`, [tenant.id]);
    const junk = await client.query(`delete from hrms_operation_records where tenant_id = $1 and resource ~ '^Resource [0-9]+$'`, [tenant.id]);
    if (junk.rowCount) log.push(`removed ${junk.rowCount} placeholder rows`);

    // Projects first: allocations and tasks reference them.
    const order = ["projects", ...Object.keys(operationalResources).filter((name) => name !== "projects")];
    for (const resourceName of order) {
      const resource = operationalResources[resourceName]!;
      const existing = await client.query(`select 1 from hrms_operation_records where tenant_id = $1 and resource = $2 limit 1`, [tenant.id, resourceName]);
      if (existing.rowCount) { if (resourceName === "projects") refs.projectId = await ids(`select id::text id from hrms_operation_records where tenant_id = $1 and resource = 'projects'`); continue; }
      const states = statesFor(resource);
      const hasEmployee = resource.fields.some((field) => field.name === "employeeId");
      let inserted = 0;
      for (let index = 0; index < PER_RESOURCE; index += 1) {
        const employee = employees[(index * 7 + resourceName.length) % employees.length]!;
        const data: Record<string, unknown> = {};
        for (const field of resource.fields) {
          if (!field.name) continue;
          const value = valueFor(field, resourceName, index, ctx, employee.id);
          if (value !== undefined && value !== null) data[field.name] = value;
        }
        if (resourceName === "projects") { data.name = pick(["Line 3 automation", "Plant ERP rollout", "Campus hiring drive", "Energy audit", "Warehouse redesign"], index); data.code = `PRJ-${100 + index}`; }
        const status = states[index % states.length]!;
        const createdAt = new Date(today.getTime() - between(1, 20, resourceName, index, "age") * DAY).toISOString();
        // The requester raises the record, so a reviewer never sees their own request in the approval inbox.
        const creator = memberships.get(employee.id) ?? ctx.fallbackMembership;
        await client.query(`insert into hrms_operation_records (tenant_id, resource, employee_id, status, data, created_by_membership_id, created_at, updated_at)
          values ($1, $2, $3, $4, $5, $6, $7, $7)`, [tenant.id, resourceName, hasEmployee ? employee.id : null, status, JSON.stringify(data), creator, createdAt]);
        inserted += 1;
      }
      if (resourceName === "projects") refs.projectId = await ids(`select id::text id from hrms_operation_records where tenant_id = $1 and resource = 'projects'`);
      log.push(`${resourceName}: ${inserted}`);
    }
    // Weekly timesheets and field visits for the Time tracking screens (their own idempotency rules).
    log.push(...(await seedTimeTracking(client, tenant.id, fallback)));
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
  const pool = new Pool({ connectionString: url, max: 6, keepAlive: true, keepAliveInitialDelayMillis: 10_000 });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  try {
    const tenants = (await pool.query<{ id: string; slug: string }>(`select t.id, t.slug from tenants t where exists (select 1 from employees e where e.tenant_id = t.id) order by t.slug`)).rows;
    for (const result of await Promise.all(tenants.map(async (tenant) => ({ slug: tenant.slug, log: await seedTenant(pool, tenant) })))) {
      console.info(`${result.slug}: ${result.log.join("; ")}`);
    }
    console.info(APPLY ? "Committed." : "Dry run — rolled back. Pass --apply to commit.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error("Operational seeding failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
