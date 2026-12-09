import "server-only";

import { z } from "zod";
import registry from "@/config/ui/lib.operational-module-registry.json";
import { sqlClient } from "@/lib/db";
import { activeCompanyScope } from "@/server/organization/active-entity";
import { departmentNameSql, locationNameSql, masterLabelSql } from "@/server/organization/org-labels";
import { listRecords } from "@/server/ops-modules/records";
import { enforce, tenantTx, type Access } from "@/server/platform/access";
import { DIMENSION_LABEL, REPORT_CATALOG, REPORT_DIMENSIONS, REPORT_FILTERS, REPORT_SUBJECTS, type ReportDimension, type ReportFilter, type ReportSubject } from "@/lib/ai/report-catalog";
import type { ChatColumn, ChatTable } from "./ledger-tools";

/**
 * Assistant report tools.
 *
 *  - `custom_report`: one subject (workforce, payroll, attendance, leave, expatriate, movement, documents,
 *    recruitment) sliced by one or two dimensions (legal entity, parent entity, cost centre, project, department,
 *    location, currency, month) over a time window, with chosen figures, filters on any slice, and the change
 *    against the window before it. The result states what it included, so the assistant can confirm it.
 *  - `report_options`: what a report can hold (subjects, figures, slices) and the organisation's own values for
 *    each slice, so the assistant asks the person with real choices before it builds a report.
 *  - `query_module_records`: the live rows of any operational register in the module registry, so a register added
 *    to the registry is readable without a new tool.
 *
 * Both run under the caller's Access: the subject's (or register's) read permission is enforced, every statement
 * goes through `tenantTx`, and the caller's company scope limits the employees counted. Results are chat tables.
 */

export const REPORT_TOOLS = ["custom_report", "report_options", "query_module_records"] as const;
export type ReportTool = (typeof REPORT_TOOLS)[number];
export const isReportTool = (name: string): name is ReportTool => (REPORT_TOOLS as readonly string[]).includes(name);

export { REPORT_DIMENSIONS, REPORT_SUBJECTS, type ReportDimension, type ReportSubject };

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DEFAULT_MONTHS = 6;
const MAX_MONTHS = 36;
const MAX_GROUPS = 60;
const RECORD_LIMIT = 50;
const DEFAULT_RECORDS = 20;
const MAX_RECORD_COLUMNS = 7;
const MAX_MEASURES = 8;
const MAX_OPTION_VALUES = 40;

const reportArgs = z.object({
  subject: z.enum(REPORT_SUBJECTS),
  groupBy: z.enum(REPORT_DIMENSIONS).optional(),
  months: z.coerce.number().int().min(1).max(MAX_MONTHS).optional(),
  from: z.string().regex(ISO_DATE).optional(),
  to: z.string().regex(ISO_DATE).optional(),
  legalEntity: z.string().trim().min(1).max(120).optional(),
  thenBy: z.enum(REPORT_DIMENSIONS).optional(),
  measures: z.array(z.string().trim().min(1).max(60)).max(MAX_MEASURES).optional(),
  department: z.string().trim().min(1).max(120).optional(),
  location: z.string().trim().min(1).max(120).optional(),
  costCentre: z.string().trim().min(1).max(120).optional(),
  project: z.string().trim().min(1).max(120).optional(),
  currency: z.string().trim().min(1).max(12).optional(),
});
const optionArgs = z.object({ subject: z.enum(REPORT_SUBJECTS).optional() });
const recordArgs = z.object({
  moduleId: z.string().trim().min(1).max(80),
  search: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(RECORD_LIMIT).optional(),
});

type Measure = { key: string; label: string; sql: string; kind: "number" | "money" };
type SubjectSpec = {
  title: string;
  permission: string;
  /** FROM clause; exposes the employee as `e` (recruitment exposes the requisition as `q` instead). */
  from: string;
  /** Date expression the window applies to; null for a position as of today. */
  date: string | null;
  /** Row filter that always applies. */
  where: string;
  measures: Measure[];
  origin: string;
  /** Dimensions this subject can be sliced by (recruitment has no employee to take an entity or currency from). */
  dimensions: readonly ReportDimension[];
  currency?: string;
};

const PERIOD_DATE = "(case when r.period ~ '^[0-9]{4}-[0-9]{2}' then to_date(left(r.period, 7) || '-01', 'YYYY-MM-DD') end)";
const minor = (key: string) => `coalesce(sum(case when (p.attributes->>'${key}') ~ '^-?[0-9]+$' then (p.attributes->>'${key}')::bigint end), 0)::bigint`;
const OPEN_STAGES = "('applied', 'screening', 'shortlisted', 'interview', 'background', 'offer_review', 'offered', 'accepted')";

export const SUBJECTS: Readonly<Record<ReportSubject, SubjectSpec>> = {
  workforce: {
    title: "Workforce", permission: "employee.read", from: "employees e", date: null, where: "true", dimensions: REPORT_DIMENSIONS,
    measures: [
      { key: "headcount", label: "Headcount", kind: "number", sql: "count(*)::int" },
      { key: "active", label: "Active", kind: "number", sql: "count(*) filter (where e.status::text = 'active')::int" },
      { key: "joined", label: "Joined in window", kind: "number", sql: "count(*) filter (where e.joining_date between $1::date and $2::date)::int" },
      { key: "expatriates", label: "Expatriates", kind: "number", sql: "count(*) filter (where e.is_expatriate)::int" },
    ],
    origin: "Employee records (employees)",
  },
  payroll: {
    title: "Payroll", permission: "payroll.read", date: PERIOD_DATE, where: "true", dimensions: REPORT_DIMENSIONS,
    from: "payroll_run_employees p join payroll_runs r on r.tenant_id = p.tenant_id and r.id = p.payroll_run_id join employees e on e.tenant_id = p.tenant_id and e.id = p.employee_id",
    measures: [
      { key: "gross", label: "Gross pay", kind: "money", sql: minor("gross_minor") },
      { key: "deductions", label: "Deductions", kind: "money", sql: minor("deductions_minor") },
      { key: "net", label: "Net pay", kind: "money", sql: minor("net_minor") },
      { key: "payslips", label: "Payslips", kind: "number", sql: "count(*)::int" },
      { key: "employees", label: "Employees paid", kind: "number", sql: "count(distinct p.employee_id)::int" },
    ],
    origin: "Payroll run lines (payroll_run_employees)", currency: "coalesce(nullif(trim(r.currency), ''), 'INR')",
  },
  attendance: {
    title: "Attendance", permission: "attendance.read", date: "a.attendance_date", where: "true", dimensions: REPORT_DIMENSIONS,
    from: "attendance_days a join employees e on e.tenant_id = a.tenant_id and e.id = a.employee_id",
    measures: [
      { key: "attendance_rate", label: "Attendance %", kind: "number", sql: "coalesce(round(100.0 * (count(*) filter (where a.status = 'present') + 0.5 * count(*) filter (where a.status = 'half_day')) / nullif(count(*) filter (where a.status in ('present', 'half_day', 'absent')), 0), 1), 0)::float" },
      { key: "present", label: "Present days", kind: "number", sql: "count(*) filter (where a.status = 'present')::int" },
      { key: "half_day", label: "Half days", kind: "number", sql: "count(*) filter (where a.status = 'half_day')::int" },
      { key: "absent", label: "Absent days", kind: "number", sql: "count(*) filter (where a.status = 'absent')::int" },
      { key: "on_leave", label: "Leave days", kind: "number", sql: "count(*) filter (where a.status = 'leave')::int" },
      { key: "overtime_hours", label: "Overtime hours", kind: "number", sql: "round(coalesce(sum(a.payable_ot_minutes), 0) / 60.0, 1)::float" },
    ],
    origin: "Daily attendance (attendance_days)",
  },
  leave: {
    title: "Leave", permission: "leave.read", date: "l.starts_on", where: "true", dimensions: REPORT_DIMENSIONS,
    from: "leave_requests l join employees e on e.tenant_id = l.tenant_id and e.id = l.employee_id",
    measures: [
      { key: "requests", label: "Requests", kind: "number", sql: "count(*)::int" },
      { key: "approved_days", label: "Approved days", kind: "number", sql: "coalesce(sum(l.requested_days) filter (where l.status = 'approved'), 0)::float" },
      { key: "pending", label: "Pending requests", kind: "number", sql: "count(*) filter (where l.status in ('pending', 'submitted'))::int" },
      { key: "rejected", label: "Rejected requests", kind: "number", sql: "count(*) filter (where l.status = 'rejected')::int" },
    ],
    origin: "Leave requests (leave_requests)",
  },
  expatriate: {
    title: "Expatriates and visas", permission: "employee.read", from: "employees e", date: null, where: "e.is_expatriate", dimensions: REPORT_DIMENSIONS,
    measures: [
      { key: "expatriates", label: "Expatriates", kind: "number", sql: "count(*)::int" },
      { key: "visas_on_file", label: "Visas on file", kind: "number", sql: "count(e.visa_type)::int" },
      { key: "expiring_60", label: "Visas expiring in 60 days", kind: "number", sql: "count(*) filter (where e.visa_expiry_date between current_date and current_date + 60)::int" },
      { key: "expired", label: "Visas expired", kind: "number", sql: "count(*) filter (where e.visa_expiry_date < current_date)::int" },
      { key: "work_permits", label: "Work permits", kind: "number", sql: "count(e.work_permit_number)::int" },
    ],
    origin: "Employee master, visa section (employees)",
  },
  movement: {
    title: "Career movement", permission: "employee.read", date: "h.effective_from", dimensions: REPORT_DIMENSIONS,
    where: "not exists (select 1 from employee_job_history s where s.tenant_id = h.tenant_id and s.supersedes_id = h.id)",
    from: "employee_job_history h join employees e on e.tenant_id = h.tenant_id and e.id = h.employee_id",
    measures: [
      { key: "movements", label: "Movements", kind: "number", sql: "count(*)::int" },
      { key: "joined", label: "Joined", kind: "number", sql: "count(*) filter (where h.movement_type = 'joined')::int" },
      { key: "promotions", label: "Promotions", kind: "number", sql: "count(*) filter (where h.movement_type = 'promotion')::int" },
      { key: "transfers", label: "Transfers", kind: "number", sql: "count(*) filter (where h.movement_type = 'transfer')::int" },
      { key: "group_moves", label: "Moves between companies", kind: "number", sql: "count(*) filter (where h.movement_type in ('group_transfer', 'secondment'))::int" },
      { key: "other", label: "Other changes", kind: "number", sql: "count(*) filter (where h.movement_type in ('redesignation', 'reporting_change', 'demotion', 'updated'))::int" },
    ],
    origin: "Job history (employee_job_history)",
  },
  documents: {
    title: "Document vault", permission: "document.read", date: "d.created_at::date", where: "true", dimensions: REPORT_DIMENSIONS,
    from: "employee_documents d join employees e on e.tenant_id = d.tenant_id and e.id = d.employee_id",
    measures: [
      { key: "documents", label: "Documents", kind: "number", sql: "count(*)::int" },
      { key: "employees", label: "Employees covered", kind: "number", sql: "count(distinct d.employee_id)::int" },
      { key: "expiring_60", label: "Expiring in 60 days", kind: "number", sql: "count(*) filter (where d.expiry_date between current_date and current_date + 60)::int" },
      { key: "expired", label: "Expired", kind: "number", sql: "count(*) filter (where d.expiry_date < current_date)::int" },
    ],
    origin: "Employee documents (employee_documents)",
  },
  recruitment: {
    title: "Recruitment", permission: "employee.read", dimensions: ["department", "location", "month"], where: "true",
    date: "(case when (a.attributes->>'applied_on') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' then left(a.attributes->>'applied_on', 10)::date else a.created_at::date end)",
    from: "applications a join requisitions q on q.tenant_id = a.tenant_id and q.id = a.requisition_id",
    measures: [
      { key: "applications", label: "Applications", kind: "number", sql: "count(*)::int" },
      { key: "in_pipeline", label: "In pipeline", kind: "number", sql: `count(*) filter (where lower(a.attributes->>'stage') in ${OPEN_STAGES})::int` },
      { key: "offers", label: "Offers", kind: "number", sql: "count(*) filter (where lower(a.attributes->>'stage') in ('offer_review', 'offered', 'accepted'))::int" },
      { key: "hired", label: "Hired", kind: "number", sql: "count(*) filter (where lower(a.attributes->>'stage') in ('converted', 'hired', 'joined'))::int" },
      { key: "rejected", label: "Rejected or withdrawn", kind: "number", sql: "count(*) filter (where lower(a.attributes->>'stage') in ('rejected', 'withdrawn', 'declined'))::int" },
    ],
    origin: "Applications against requisitions (applications)",
  },
};

const FILTER_INPUT: Readonly<Record<ReportFilter, "department" | "location" | "costCentre" | "project" | "currency">> = {
  department: "department", location: "location", cost_centre: "costCentre", project: "project", currency: "currency",
};

/** The figures to show: those the person asked for (by key or label), in catalogue order; all when none match. Pure. */
export function chooseMeasures<T extends { key: string; label: string }>(available: readonly T[], wanted: readonly string[] | undefined): { chosen: T[]; unknown: string[] } {
  if (!wanted?.length) return { chosen: [...available], unknown: [] };
  const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "");
  const match = (name: string) => available.find((item) => norm(item.key) === norm(name) || norm(item.label) === norm(name)) ?? available.find((item) => norm(item.label).includes(norm(name)) || norm(name).includes(norm(item.key)));
  const hits = new Set<string>();
  const unknown: string[] = [];
  for (const name of wanted) { const hit = match(name); if (hit) hits.add(hit.key); else unknown.push(name); }
  const chosen = available.filter((item) => hits.has(item.key));
  return { chosen: chosen.length ? chosen : [...available], unknown };
}

/** The grouping expression for one subject and dimension. Trusted SQL: columns and literals only, never caller input. */
export function dimensionSql(subject: ReportSubject, dimension: ReportDimension): string {
  const spec = SUBJECTS[subject];
  if (dimension === "month") return `to_char(${spec.date ?? "e.joining_date"}, 'YYYY-MM')`;
  if (subject === "recruitment") {
    return dimension === "location"
      ? masterLabelSql("locations", "q.tenant_id", "coalesce(q.attributes->>'location', q.attributes->>'Location')")
      : `coalesce((select d.attributes->>'name' from departments d where d.tenant_id = q.tenant_id and d.id = q.department_id), ${masterLabelSql("departments", "q.tenant_id", "(q.attributes->>'department')")})`;
  }
  switch (dimension) {
    case "legal_entity":
      return "(select le.legal_name from legal_entities le where le.tenant_id = e.tenant_id and le.id = e.legal_entity_id)";
    case "parent_entity":
      return `(select coalesce(pe.legal_name, le.legal_name) from legal_entities le left join legal_entities pe on pe.tenant_id = le.tenant_id and pe.id = le.parent_legal_entity_id
                where le.tenant_id = e.tenant_id and le.id = e.legal_entity_id)`;
    case "cost_centre":
      return `coalesce((select c.attributes->>'name' from cost_centers c where c.tenant_id = e.tenant_id and c.attributes->>'code' = e.cost_center order by c.created_at limit 1), nullif(trim(e.cost_center), ''))`;
    case "project":
      return "nullif(trim(e.metadata->'project'->>'name'), '')";
    case "department":
      return departmentNameSql("e");
    case "location":
      return locationNameSql("e");
    case "currency":
      return spec.currency ?? "coalesce(nullif(trim(e.payroll_currency), ''), nullif(trim(e.currency), ''), 'INR')";
  }
}

export type ReportWindow = { from: string; to: string; previousFrom: string; previousTo: string };

/** The reporting window and the equal-length window before it. `today` is YYYY-MM-DD. Pure: tested directly. */
export function reportWindow(today: string, input: { months?: number; from?: string; to?: string }): ReportWindow {
  const day = (value: string) => new Date(`${value}T00:00:00Z`);
  const text = (value: Date) => value.toISOString().slice(0, 10);
  const to = input.to && input.to <= today ? input.to : today;
  let from = input.from && input.from <= to ? input.from : null;
  if (!from) {
    const start = day(to);
    start.setUTCMonth(start.getUTCMonth() - (input.months ?? DEFAULT_MONTHS));
    start.setUTCDate(start.getUTCDate() + 1);
    from = text(start);
  }
  const length = Math.round((day(to).getTime() - day(from).getTime()) / 864e5) + 1;
  const previousTo = day(from);
  previousTo.setUTCDate(previousTo.getUTCDate() - 1);
  const previousFrom = new Date(previousTo.getTime() - (length - 1) * 864e5);
  return { from, to, previousFrom: text(previousFrom), previousTo: text(previousTo) };
}

export type ReportSummary = {
  measure: string; total: number; previousTotal: number | null; changePercent: number | null;
  highest: { group: string; value: number } | null; lowest: { group: string; value: number } | null; groups: number;
};

/** Executive summary of the first measure: total, change against the previous window, highest and lowest group. Pure. */
export function summarise(measure: string, rows: ReadonlyArray<{ group: string; value: number }>, total: number, previousTotal: number | null): ReportSummary {
  const sorted = [...rows].sort((a, b) => b.value - a.value);
  const changePercent = previousTotal === null || previousTotal === 0 ? null : Math.round(((total - previousTotal) / Math.abs(previousTotal)) * 1000) / 10;
  return {
    measure, total, previousTotal, changePercent, groups: rows.length,
    highest: sorted[0] ?? null, lowest: sorted.length > 1 ? sorted[sorted.length - 1]! : null,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function customReport(access: Access, raw: unknown) {
  const input = reportArgs.parse(raw ?? {});
  const spec = SUBJECTS[input.subject];
  enforce(access.context, spec.permission, { tenantId: access.tenantId });
  const requested = input.groupBy ?? "department";
  const dimension: ReportDimension = spec.dimensions.includes(requested) ? requested : "department";
  const second: ReportDimension | null = input.thenBy && input.thenBy !== dimension && spec.dimensions.includes(input.thenBy) ? input.thenBy : null;
  const { chosen: measures, unknown: unknownMeasures } = chooseMeasures(spec.measures, input.measures);
  const applied = REPORT_FILTERS.filter((filter) => input[FILTER_INPUT[filter]] && spec.dimensions.includes(filter));
  const ignored = REPORT_FILTERS.filter((filter) => input[FILTER_INPUT[filter]] && !spec.dimensions.includes(filter));
  const employeeBased = input.subject !== "recruitment";
  const [todayRows, scope] = await Promise.all([
    tenantTx(access, [sqlClient.query(`select to_char((now() at time zone coalesce((select s.timezone from tenant_settings s where s.tenant_id = $1 limit 1), 'Asia/Kolkata'))::date, 'YYYY-MM-DD') as today`, [access.tenantId])]),
    activeCompanyScope(access),
  ]);
  const today = ((todayRows[0] as Array<{ today: string }>)[0]?.today) ?? new Date().toISOString().slice(0, 10);
  const window = reportWindow(today, input);
  const companies = scope.companyIds === "ALL" ? null : scope.companyIds;
  const entity = input.legalEntity ?? null;
  const entityId = entity && UUID.test(entity) ? entity : null;

  // $1 from, $2 to, $3 tenant, $4 company scope, $5 legal entity id, $6 legal entity name, $7… one value per applied filter
  const filterValues = applied.map((filter) => input[FILTER_INPUT[filter]] as string);
  const filters = [
    ...applied.map((filter, index) => `coalesce(${dimensionSql(input.subject, filter)}, '') ilike '%' || $${7 + index}::text || '%'`),
    `${employeeBased ? "e" : "a"}.tenant_id = $3::uuid`, spec.where,
    ...(spec.date ? [`${spec.date} between $1::date and $2::date`] : ["$1::date is not null and $2::date is not null"]),
    ...(employeeBased
      ? [
          "($4::uuid[] is null or e.legal_entity_id = any($4::uuid[]))",
          `($5::uuid is null or e.legal_entity_id = $5::uuid or exists (select 1 from legal_entities x where x.tenant_id = e.tenant_id and x.id = e.legal_entity_id and x.parent_legal_entity_id = $5::uuid))`,
          `($6::text is null or exists (select 1 from legal_entities x left join legal_entities xp on xp.tenant_id = x.tenant_id and xp.id = x.parent_legal_entity_id
              where x.tenant_id = e.tenant_id and x.id = e.legal_entity_id and (x.legal_name ilike '%' || $6 || '%' or xp.legal_name ilike '%' || $6 || '%')))`,
        ]
      : ["$4::uuid[] is null or true", "$5::uuid is null or true", "$6::text is null or true"]),
  ].map((clause) => `(${clause})`).join(" and ");
  const currencySql = spec.currency ? `min(${spec.currency}) as currency_low, max(${spec.currency}) as currency_high,` : "";
  const first = measures[0]!;
  const params = (from: string, to: string) => [from, to, access.tenantId, companies, entityId, entityId ? null : entity, ...filterValues];
  const secondSql = second ? `coalesce(${dimensionSql(input.subject, second)}, 'Unassigned') as group_two,` : "";
  const select = (from: string, to: string) => sqlClient.query(
    `select coalesce(${dimensionSql(input.subject, dimension)}, 'Unassigned') as group_name, ${secondSql} ${currencySql} ${measures.map((m) => `${m.sql} as "${m.key}"`).join(", ")}
       from ${spec.from} where ${filters} group by ${second ? "1, 2" : "1"} order by ${dimension === "month" ? "1 asc" : `"${first.key}" desc nulls last, 1 asc`}${second ? ", 2 asc" : ""} limit ${MAX_GROUPS}`,
    params(from, to),
  );
  const totals = (from: string, to: string) => sqlClient.query(`select ${first.sql} as total from ${spec.from} where ${filters}`, params(from, to));
  const results = await tenantTx(access, [select(window.from, window.to), totals(window.from, window.to), ...(spec.date ? [totals(window.previousFrom, window.previousTo)] : [])]);
  const rows = results[0] as Array<Record<string, unknown>>;
  const total = Number((results[1] as Array<{ total: unknown }>)[0]?.total ?? 0);
  const previousTotal = spec.date ? Number((results[2] as Array<{ total: unknown }>)[0]?.total ?? 0) : null;

  const currencies = new Set(rows.flatMap((row) => [row.currency_low, row.currency_high]).filter((value): value is string => typeof value === "string"));
  const singleCurrency = currencies.size <= 1;
  const moneyAsNumber = !singleCurrency;
  const columns: ChatColumn[] = [
    { key: "group", label: DIMENSION_LABEL[dimension] },
    ...(second ? [{ key: "group_two", label: DIMENSION_LABEL[second] } satisfies ChatColumn] : []),
    ...(spec.currency && moneyAsNumber && dimension !== "currency" && second !== "currency" ? [{ key: "currency", label: "Currency" } satisfies ChatColumn] : []),
    ...measures.map((m): ChatColumn => ({ key: m.key, label: m.label, kind: m.kind === "money" && moneyAsNumber ? "number" : m.kind })),
  ];
  const tableRows = rows.map((row) => {
    const out: Record<string, unknown> = { group: String(row.group_name), ...(second ? { group_two: String(row.group_two) } : {}) };
    if (spec.currency && moneyAsNumber) out.currency = row.currency_low === row.currency_high ? row.currency_low : `${String(row.currency_low)} / ${String(row.currency_high)}`;
    for (const m of measures) {
      const value = Number(row[m.key] ?? 0);
      out[m.key] = m.kind === "money" && moneyAsNumber ? Math.round(value) / 100 : value;
    }
    return out;
  });
  const scale = first.kind === "money" ? 100 : 1;
  const summary = summarise(first.label, rows.map((row) => ({ group: second ? `${String(row.group_name)} · ${String(row.group_two)}` : String(row.group_name), value: Number(row[first.key] ?? 0) / scale })), total / scale, previousTotal === null ? null : previousTotal / scale);
  const filtersApplied = Object.fromEntries([
    ...(entity ? [["legal entity", entity] as const] : []),
    ...applied.map((filter) => [DIMENSION_LABEL[filter].toLowerCase(), input[FILTER_INPUT[filter]] as string] as const),
  ]);
  const notes = [
    ...(dimension !== requested ? [`${spec.title} cannot be sliced by ${DIMENSION_LABEL[requested].toLowerCase()}; it is shown by ${DIMENSION_LABEL[dimension].toLowerCase()} (available: ${spec.dimensions.map((d) => DIMENSION_LABEL[d].toLowerCase()).join(", ")}).`] : []),
    ...(input.thenBy && !second && input.thenBy !== dimension ? [`${spec.title} cannot also be sliced by ${DIMENSION_LABEL[input.thenBy].toLowerCase()}.`] : []),
    ...(unknownMeasures.length ? [`These figures are not held for ${spec.title.toLowerCase()}: ${unknownMeasures.join(", ")}. Available: ${spec.measures.map((m) => m.label).join(", ")}.`] : []),
    ...(ignored.length ? [`${spec.title} cannot be filtered by ${ignored.map((filter) => DIMENSION_LABEL[filter].toLowerCase()).join(", ")}; that filter was not applied.`] : []),
    ...(rows.length === 0 ? ["No rows match this subject, window and filters. Check the filter values with report_options."] : []),
  ];
  const table: ChatTable = {
    title: `${spec.title} by ${DIMENSION_LABEL[dimension].toLowerCase()}${second ? ` and ${DIMENSION_LABEL[second].toLowerCase()}` : ""}, ${window.from} to ${window.to}`,
    columns, rows: tableRows, total: tableRows.length, shown: tableRows.length, origin: spec.origin,
    ...(spec.currency && singleCurrency ? { currency: [...currencies][0] ?? "INR" } : {}),
  };
  return {
    available: true,
    table,
    summary,
    window: { from: window.from, to: window.to, comparedWith: spec.date ? { from: window.previousFrom, to: window.previousTo } : null },
    included: {
      subject: spec.title, figures: measures.map((m) => m.label), slicedBy: [DIMENSION_LABEL[dimension], ...(second ? [DIMENSION_LABEL[second]] : [])],
      filters: filtersApplied, rows: tableRows.length, source: spec.origin,
      canAdd: { figures: spec.measures.filter((m) => !measures.includes(m)).map((m) => m.label), slices: spec.dimensions.filter((d) => d !== dimension && d !== second).map((d) => DIMENSION_LABEL[d]) },
    },
    ...(notes.length ? { note: notes.join(" ") } : {}),
    ...(spec.date ? {} : { asOf: today }),
  };
}

type RegistryField = { key: string; label: string };
type RegistryModule = { id: string; title: string; description?: string; fields?: RegistryField[]; stateLabel?: string };
const MODULES = registry.modules as RegistryModule[];

/** The register the caller means: its id, or the closest title. Pure: tested directly. */
export function resolveRegister(query: string, modules: readonly RegistryModule[] = MODULES): RegistryModule | null {
  const wanted = query.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const exact = modules.find((item) => item.id === wanted);
  if (exact) return exact;
  const words = wanted.split("_").filter((word) => word.length > 2);
  let best: { register: RegistryModule; score: number } | null = null;
  for (const register of modules) {
    const hay = `${register.id} ${register.title}`.toLowerCase();
    const score = words.filter((word) => hay.includes(word)).length;
    if (score > 0 && (!best || score > best.score)) best = { register, score };
  }
  return best && best.score >= Math.max(1, Math.ceil(words.length / 2)) ? best.register : null;
}

const snake = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();

export async function queryModuleRecords(access: Access, raw: unknown) {
  const input = recordArgs.parse(raw ?? {});
  const register = resolveRegister(input.moduleId);
  if (!register) {
    return { available: false, message: `No register matches '${input.moduleId}'. Choose one of the registers listed.`, registers: MODULES.map((item) => ({ id: item.id, title: item.title })) };
  }
  const limit = input.limit ?? DEFAULT_RECORDS;
  // listRecords enforces the register's own read permission and runs every statement in tenantTx.
  const { items, total } = await listRecords(access, register.id, { page: 1, pageSize: limit, search: input.search ?? null });
  const fields = (register.fields ?? []).filter((field) => field.key !== "status").filter((field) => items.length === 0 || items.some((item) => {
    const value = item.attributes[field.key] ?? item.attributes[snake(field.key)];
    return value !== undefined && value !== null && value !== "" && typeof value !== "object";
  })).slice(0, MAX_RECORD_COLUMNS);
  const columns: ChatColumn[] = [...fields.map((field): ChatColumn => ({ key: field.key, label: field.label })), { key: "status", label: register.stateLabel ?? "Status", kind: "status" }];
  const table: ChatTable = {
    title: register.title,
    columns,
    rows: items.map((item) => ({
      ...Object.fromEntries(fields.map((field) => [field.key, item.attributes[field.key] ?? item.attributes[snake(field.key)] ?? null])),
      status: item.status ?? (typeof item.attributes.status === "string" ? item.attributes.status : null),
    })),
    total, shown: items.length, origin: `${register.title} register`,
  };
  return { available: true, table, source: { id: register.id, title: register.title, description: register.description ?? null } };
}

/**
 * What a report can hold, with the organisation's own values for every slice (within the caller's company scope),
 * so the assistant can offer real choices and confirm a report's contents before building it.
 */
export async function reportOptions(access: Access, raw: unknown) {
  const input = optionArgs.parse(raw ?? {});
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const scope = await activeCompanyScope(access);
  const companies = scope.companyIds === "ALL" ? null : scope.companyIds;
  const sliceable = REPORT_DIMENSIONS.filter((dimension) => dimension !== "month");
  const results = await tenantTx(access, sliceable.map((dimension) => sqlClient.query(
    `select value, count(*)::int as employees from (
       select ${dimensionSql("workforce", dimension)} as value from employees e
        where e.tenant_id = $1::uuid and ($2::uuid[] is null or e.legal_entity_id = any($2::uuid[]))) slice
      where value is not null group by 1 order by 2 desc, 1 asc limit ${MAX_OPTION_VALUES}`,
    [access.tenantId, companies],
  )));
  const values = Object.fromEntries(sliceable.map((dimension, index) => [dimension, (results[index] as Array<{ value: string; employees: number }>).map((row) => ({ name: row.value, employees: row.employees }))]));
  const subjects = (input.subject ? [input.subject] : REPORT_SUBJECTS).map((subject) => ({
    subject, title: REPORT_CATALOG[subject].title, about: REPORT_CATALOG[subject].about, source: REPORT_CATALOG[subject].origin,
    figures: REPORT_CATALOG[subject].measures.map((measure) => ({ key: measure.key, label: measure.label })),
    slices: REPORT_CATALOG[subject].dimensions.map((dimension) => ({ key: dimension, label: DIMENSION_LABEL[dimension] })),
    filters: REPORT_FILTERS.filter((filter) => REPORT_CATALOG[subject].dimensions.includes(filter)).map((filter) => FILTER_INPUT[filter]),
  }));
  return { available: true, subjects, values, window: { defaultMonths: DEFAULT_MONTHS, maxMonths: MAX_MONTHS }, exports: ["CSV", "Excel", "PDF"] };
}

export async function runReportTool(access: Access, tool: ReportTool, raw: unknown) {
  switch (tool) {
    case "custom_report": return customReport(access, raw);
    case "report_options": return reportOptions(access, raw);
    case "query_module_records": return queryModuleRecords(access, raw);
  }
}
