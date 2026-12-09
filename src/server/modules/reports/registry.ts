import "server-only";

import { leaveReport } from "@/server/modules/leave-ops/report";
import { loadStatutoryDues } from "@/server/modules/statutory-dues/dues-service";
import { attendanceScopeKind, resolveAttendanceScope } from "@/server/attendance/service";
import { historyRange } from "@/server/attendance/team-history-register";
import { activityVisibility } from "@/server/identity/visibility";
import { listPayslips } from "@/server/payroll/payslips";
import { listWageRegister } from "@/server/payroll/wage-register";
import { enforce, type Access } from "@/server/platform/access";
import { HttpError, moneyView } from "@/server/platform/http";
import type { InsightsLink, ReportColumn, ReportColumnType, ReportDomain, ReportFilterKey, ReportFilters, ReportLabelSet, ReportRow, ReportScope } from "@/lib/reports/types";
import { selectAttendanceDays, selectAttendanceSummary, selectAuditTrail, selectEmployeeMaster, selectHeadcount, selectShiftNames, type AttendanceDayRow } from "./repository";

/**
 * The report registry: ONE typed catalogue behind the Reports hub and every module's Reports entry.
 *
 * Each definition names its domain, locale keys, the permissions that make it visible (`anyOf`, or `selfService` for
 * reports every linked employee may run on their own rows), its filters, columns, the Insights dashboard it pairs
 * with, and its data source. Sources reuse the owning module's service (break register, team history, leave report,
 * wage register, payslips, statutory dues), so the scoping and masking rules of those screens apply unchanged; a
 * definition without a source is listed as pending and never returns rows.
 */

export type ReportPage = { limit: number; offset: number };
export type SourceResult = { rows: ReportRow[]; total: number; scope: ReportScope };
export type ReportSource = (access: Access, filters: ReportFilters, page: ReportPage) => Promise<SourceResult>;

export type ReportDefinition = {
  id: string;
  domain: ReportDomain;
  access: { anyOf: readonly string[]; selfService?: boolean };
  filters: readonly ReportFilterKey[];
  /** Filters the run refuses without (e.g. a payroll period). */
  required?: readonly ReportFilterKey[];
  columns: readonly ReportColumn[];
  insights: InsightsLink | null;
  source: ReportSource | null;
};

const col = (key: string, type: ReportColumnType = "text"): ReportColumn => ({ key, labelKey: `reports.columns.${key}`, type });
const label = (key: string, labelSet: ReportLabelSet): ReportColumn => ({ key, labelKey: `reports.columns.${key}`, type: "label", labelSet });

const INSIGHTS = {
  people: { tab: "analytics", sub: "analytics_people" },
  workforce: { tab: "analytics", sub: "analytics_workforce" },
  payroll: { tab: "analytics", sub: "analytics_payroll" },
  talent: { tab: "analytics", sub: "analytics_talent" },
} as const satisfies Record<string, InsightsLink>;

/** In-memory paging and the generic text filters for sources that return a bounded full list. */
export function pageRows(rows: ReportRow[], page: ReportPage): { rows: ReportRow[]; total: number } {
  return { rows: rows.slice(page.offset, page.offset + page.limit), total: rows.length };
}

export function matchText(row: ReportRow, filters: ReportFilters, keys: { department?: string; location?: string; search: readonly string[] }): boolean {
  const eq = (key: string | undefined, wanted: string | undefined) => !wanted || !key || String(row[key] ?? "").toLowerCase() === wanted.toLowerCase();
  if (!eq(keys.department, filters.department) || !eq(keys.location, filters.location)) return false;
  const needle = filters.search?.trim().toLowerCase();
  return !needle || keys.search.some((key) => String(row[key] ?? "").toLowerCase().includes(needle));
}

const money = (minor: number | null, currency: string): string | null => (minor === null ? null : moneyView(Math.trunc(minor), currency).amount);

/** The last completed calendar month (YYYY-MM): payroll registers default to the closed period, not the open one. */
export function lastClosedPeriod(now: Date = new Date()): string {
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  return month.toISOString().slice(0, 7);
}

/** Day-level attendance row as a report row (break and overtime registers share it). */
function dayRow(row: AttendanceDayRow): ReportRow {
  return {
    attendance_date: row.attendance_date, employee_code: row.employee_code, employee_name: row.employee_name, department: row.department, shift: row.shift,
    gross_span_minutes: row.gross_span_minutes, break_minutes: row.break_minutes, productive_minutes: row.productive_minutes, overtime_minutes: row.overtime_minutes, day_status: row.day_status,
  };
}

async function peopleScope(access: Access): Promise<{ ids: string[]; scope: ReportScope }> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const orgWide = attendanceScopeKind(access.context) === "tenant";
  const visible = await activityVisibility(access, { orgWide });
  return { ids: [...visible.employeeIds], scope: orgWide ? "tenant" : "team" };
}

const attendanceScopeOf = (kind: string): ReportScope => (kind === "tenant" ? "tenant" : "team");

export const REPORT_REGISTRY: readonly ReportDefinition[] = [
  /* ---------- People ---------- */
  {
    id: "employee_master",
    domain: "people",
    access: { anyOf: ["employee.read"] },
    filters: ["legalEntityId", "department", "location", "status", "search"],
    columns: [col("employee_code"), col("employee_name"), col("designation"), col("department"), col("location"), col("legal_entity"), label("category", "category"), col("status", "status"), col("joining_date", "date"), col("manager_name")],
    insights: INSIGHTS.people,
    source: async (access, filters, page) => {
      const { ids, scope } = await peopleScope(access);
      const result = await selectEmployeeMaster(access, { employeeIds: ids, filters, limit: page.limit, offset: page.offset });
      return { rows: result.rows, total: result.total, scope };
    },
  },
  {
    id: "headcount_by_department",
    domain: "people",
    access: { anyOf: ["employee.read"] },
    filters: ["legalEntityId", "department", "location"],
    columns: [col("department"), col("location"), col("active", "number"), col("on_notice", "number"), col("separated", "number"), col("total", "number")],
    insights: INSIGHTS.people,
    source: async (access, filters, page) => {
      const { ids, scope } = await peopleScope(access);
      const rows = await selectHeadcount(access, { employeeIds: ids, filters });
      return { ...pageRows(rows, page), scope };
    },
  },
  { id: "attrition_register", domain: "people", access: { anyOf: ["employee.read"] }, filters: ["period", "legalEntityId", "department", "location"], columns: [], insights: INSIGHTS.people, source: null },

  /* ---------- Attendance & time ---------- */
  {
    id: "team_attendance_summary",
    domain: "attendance_time",
    access: { anyOf: ["attendance.read"] },
    filters: ["from", "to", "department", "location", "search"],
    columns: [
      col("employee_code"), col("employee_name"), col("department"), col("location"), col("recorded_days", "number"), col("present_days", "number"), col("half_days", "number"),
      col("absent_days", "number"), col("leave_days", "number"), col("holiday_days", "number"), col("weekly_off_days", "number"), col("productive_minutes", "minutes"),
      col("overtime_minutes", "minutes"), col("gate_pass_minutes", "minutes"),
    ],
    insights: INSIGHTS.workforce,
    source: async (access, filters, page) => {
      // The processed day ledger (attendance_days) is what the Attendance screens count; default range: the last 30 days.
      const range = historyRange(filters.from ?? null, filters.to ?? null);
      const scope = await resolveAttendanceScope(access);
      const rows = (await selectAttendanceSummary(access, { employeeIds: scope.employeeIds, from: range.from, to: range.to, filters })).map((row): ReportRow => ({ ...row }));
      return { ...pageRows(rows, page), scope: attendanceScopeOf(scope.kind) };
    },
  },
  {
    id: "break_register",
    domain: "attendance_time",
    access: { anyOf: ["attendance.read"] },
    filters: ["from", "to", "department", "location", "search"],
    columns: [col("attendance_date", "date"), col("employee_code"), col("employee_name"), col("department"), col("shift"), col("gross_span_minutes", "minutes"), col("break_minutes", "minutes"), col("productive_minutes", "minutes"), col("day_status", "status")],
    insights: INSIGHTS.workforce,
    source: async (access, filters, page) => {
      const range = historyRange(filters.from ?? null, filters.to ?? null);
      const scope = await resolveAttendanceScope(access);
      const result = await selectAttendanceDays(access, { kind: "breaks", employeeIds: scope.employeeIds, from: range.from, to: range.to, filters, limit: page.limit, offset: page.offset });
      return { rows: result.rows.map(dayRow), total: result.total, scope: attendanceScopeOf(scope.kind) };
    },
  },
  {
    id: "overtime_register",
    domain: "attendance_time",
    access: { anyOf: ["attendance.read"] },
    filters: ["from", "to", "department", "location", "search"],
    columns: [col("attendance_date", "date"), col("employee_code"), col("employee_name"), col("department"), col("shift"), col("gross_span_minutes", "minutes"), col("productive_minutes", "minutes"), col("overtime_minutes", "minutes"), col("day_status", "status")],
    insights: INSIGHTS.workforce,
    source: async (access, filters, page) => {
      const range = historyRange(filters.from ?? null, filters.to ?? null);
      const scope = await resolveAttendanceScope(access);
      const result = await selectAttendanceDays(access, { kind: "overtime", employeeIds: scope.employeeIds, from: range.from, to: range.to, filters, limit: page.limit, offset: page.offset });
      return { rows: result.rows.map(dayRow), total: result.total, scope: attendanceScopeOf(scope.kind) };
    },
  },
  { id: "muster_roll", domain: "attendance_time", access: { anyOf: ["attendance.read"] }, filters: ["period", "legalEntityId", "location"], columns: [], insights: INSIGHTS.workforce, source: null },

  /* ---------- Leave ---------- */
  {
    id: "leave_by_type",
    domain: "leave",
    access: { anyOf: ["leave.read"], selfService: true },
    filters: ["search"],
    columns: [col("leave_type"), col("days", "number"), col("requests", "number")],
    insights: null,
    source: async (access, filters, page) => {
      const report = await leaveReport(access);
      const rows = report.types.map((row): ReportRow => ({ leave_type: row.name, days: row.days, requests: row.requests })).filter((row) => matchText(row, filters, { search: ["leave_type"] }));
      return { ...pageRows(rows, page), scope: report.scope === "self" ? "self" : "tenant" };
    },
  },
  {
    id: "leave_monthly_trend",
    domain: "leave",
    access: { anyOf: ["leave.read"], selfService: true },
    filters: [],
    columns: [col("month", "period"), col("approved_days", "number"), col("pending_days", "number"), col("rejected_days", "number"), col("requests", "number")],
    insights: null,
    source: async (access, _filters, page) => {
      const report = await leaveReport(access);
      const rows = report.months.map((row): ReportRow => ({ month: row.month, approved_days: row.approved, pending_days: row.pending, rejected_days: row.rejected, requests: row.requests }));
      return { ...pageRows(rows, page), scope: report.scope === "self" ? "self" : "tenant" };
    },
  },
  { id: "leave_balance", domain: "leave", access: { anyOf: ["leave.read"], selfService: true }, filters: ["period", "department", "location"], columns: [], insights: null, source: null },

  /* ---------- Payroll ---------- */
  {
    id: "payslip_register",
    domain: "payroll",
    access: { anyOf: ["payroll.read"], selfService: true },
    filters: ["period", "status"],
    columns: [col("period", "period"), col("employee_code"), col("employee_name"), col("run"), col("currency"), col("gross", "money"), col("deductions", "money"), col("net", "money"), col("status", "status")],
    insights: INSIGHTS.payroll,
    source: async (access, filters, page) => {
      const pageSize = Math.max(1, page.limit);
      const result = await listPayslips(access, { period: filters.period ?? null, state: filters.status ?? null, page: Math.floor(page.offset / pageSize) + 1, pageSize });
      const rows = result.items.map((slip): ReportRow => ({
        period: slip.period, employee_code: slip.employeeCode, employee_name: slip.employeeName, run: slip.runDisplayCode, currency: slip.currency,
        // A payslip whose run has not calculated totals yet has no amounts: report them as missing, never as 0.
        gross: slip.totalsRecorded ? money(slip.grossMinor, slip.currency) : null, deductions: slip.totalsRecorded ? money(slip.deductionsMinor, slip.currency) : null,
        net: slip.totalsRecorded ? money(slip.netMinor, slip.currency) : null, status: slip.state,
      }));
      return { rows, total: result.total, scope: result.scope === "all" ? "tenant" : "self" };
    },
  },
  {
    id: "wage_register",
    domain: "payroll",
    access: { anyOf: ["payroll.read"] },
    filters: ["period", "department", "location", "search"],
    required: ["period"],
    columns: [col("employee_code"), col("employee_name"), col("designation"), col("department"), col("location"), col("shift"), col("attended_days", "number"), col("payable_ot_minutes", "minutes"), col("currency"), col("basic", "money"), col("gross", "money"), col("net", "money")],
    insights: INSIGHTS.payroll,
    source: async (access, filters, page) => {
      enforce(access.context, "payroll.read", { tenantId: access.tenantId });
      const period = filters.period ?? lastClosedPeriod();
      if (filters.department || filters.location) {
        // The wage register pages in SQL without org filters: read the bounded register once and filter here.
        const all = await listWageRegister(access, { period, search: filters.search ?? "", page: 1, pageSize: 5000 });
        const rows = (await withShiftNames(access, all.items)).filter((row) => matchText(row, filters, { department: "department", location: "location", search: [] }));
        return { ...pageRows(rows, page), scope: "tenant" };
      }
      const pageSize = Math.max(1, page.limit);
      const result = await listWageRegister(access, { period, search: filters.search ?? "", page: Math.floor(page.offset / pageSize) + 1, pageSize });
      return { rows: await withShiftNames(access, result.items), total: result.total, scope: "tenant" };
    },
  },
  { id: "salary_variance", domain: "payroll", access: { anyOf: ["payroll.read"] }, filters: ["period", "legalEntityId", "department", "costCentre"], columns: [], insights: INSIGHTS.payroll, source: null },
  { id: "loan_register", domain: "payroll", access: { anyOf: ["payroll.read"] }, filters: ["status", "department"], columns: [], insights: null, source: null },

  /* ---------- Statutory ---------- */
  {
    id: "statutory_dues",
    domain: "statutory",
    access: { anyOf: ["compliance.filing.read"] },
    filters: ["period"],
    columns: [label("head", "statutory_head"), col("legal_entity"), label("state_code", "state"), col("currency"), col("employee_share", "money"), col("employer_share", "money"), col("total", "money"), col("employees", "number"), col("due_date", "date"), col("status", "status"), col("overdue_days", "number")],
    insights: null,
    source: async (access, filters, page) => {
      const view = await loadStatutoryDues(access, filters.period ?? null);
      const rows = view.rows.map((due): ReportRow => ({
        head: due.head, legal_entity: due.legalEntityName, state_code: due.stateCode, currency: due.currency,
        employee_share: money(Number(due.employeeMinor), due.currency), employer_share: due.employerMinor === null ? null : money(Number(due.employerMinor), due.currency), total: money(Number(due.totalMinor), due.currency), employees: due.employees,
        // A pending due that is not past its date is 0 days overdue; a filed one has no overdue count.
        due_date: due.dueDate, status: due.status, overdue_days: due.overdueDays ?? (due.status === "pending" && due.dueDate ? 0 : null),
      }));
      return { ...pageRows(rows, page), scope: "tenant" };
    },
  },
  { id: "pf_ecr_register", domain: "statutory", access: { anyOf: ["compliance.filing.read"] }, filters: ["period", "legalEntityId"], columns: [], insights: null, source: null },
  { id: "gratuity_form_f", domain: "statutory", access: { anyOf: ["compliance.filing.read"] }, filters: ["legalEntityId", "location"], columns: [], insights: null, source: null },

  /* ---------- Talent, recruitment, assets ---------- */
  // Pending sources. The visibility gate mirrors the owning surfaces today (talent and performance cockpits, assets list: `employee.read`);
  // wiring a source must add its own scope and masking before it returns rows.
  { id: "performance_ratings", domain: "talent", access: { anyOf: ["employee.read"] }, filters: ["period", "department"], columns: [], insights: INSIGHTS.talent, source: null },
  { id: "hiring_funnel", domain: "recruitment", access: { anyOf: ["employee.read"] }, filters: ["from", "to", "department", "location"], columns: [], insights: INSIGHTS.talent, source: null },
  { id: "asset_register", domain: "assets", access: { anyOf: ["employee.read"] }, filters: ["location", "status"], columns: [], insights: null, source: null },

  /* ---------- Audit ---------- */
  {
    id: "audit_trail",
    domain: "audit",
    access: { anyOf: ["audit.read"] },
    filters: ["from", "to", "search"],
    columns: [col("occurred_at", "datetime"), label("action", "audit_action"), label("entity_type", "record_type"), col("actor"), col("reason")],
    insights: null,
    source: async (access, filters, page) => {
      enforce(access.context, "audit.read", { tenantId: access.tenantId });
      // The activity ladder decides whose actions the caller may see (same rule as the audit log screen).
      const visible = await activityVisibility(access);
      const result = await selectAuditTrail(access, { filters, actors: { userIds: visible.userIds, seesPlatformActions: visible.seesPlatformActions }, limit: page.limit, offset: page.offset });
      return { rows: result.rows, total: result.total, scope: "tenant" };
    },
  },
];

type WageItem = Awaited<ReturnType<typeof listWageRegister>>["items"][number];

/** Wage rows with shift codes resolved to the shift master's name. */
async function withShiftNames(access: Access, items: readonly WageItem[]): Promise<ReportRow[]> {
  const names = await selectShiftNames(access, items.map((item) => item.shift ?? ""));
  return items.map((item) => wageRow(item, names));
}

function wageRow(row: WageItem, shiftNames: ReadonlyMap<string, string>): ReportRow {
  return {
    employee_code: row.employeeCode, employee_name: row.name, designation: row.designation, department: row.departmentName, location: row.locationName,
    shift: row.shift ? shiftNames.get(row.shift) ?? row.shift : null, attended_days: row.attendedDays, payable_ot_minutes: row.payableOtMinutes, currency: row.currency,
    basic: money(row.basicMinor, row.currency), gross: money(row.grossMinor, row.currency), net: money(row.netMinor, row.currency),
  };
}

const BY_ID = new Map(REPORT_REGISTRY.map((definition) => [definition.id, definition]));

/** Visibility for the catalogue (pure, unit-tested): any listed permission, or self-service with a linked employee. */
export function canSeeReport(definition: Pick<ReportDefinition, "access">, context: { permissions: readonly string[]; employeeId?: string | null }): boolean {
  if (definition.access.anyOf.some((key) => context.permissions.includes(key))) return true;
  return Boolean(definition.access.selfService && context.employeeId);
}

/** The definition the caller may use, or 404 (never reveals a report the role cannot see). */
export function reportFor(access: Access, id: string): ReportDefinition {
  const definition = BY_ID.get(id);
  if (!definition || !canSeeReport(definition, access.context)) {
    throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested report was not found." });
  }
  return definition;
}

export function reportExists(id: string): boolean {
  return BY_ID.has(id);
}
