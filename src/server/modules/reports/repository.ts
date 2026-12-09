import "server-only";

import { sqlClient } from "@/lib/db";
import { departmentNameSql, locationNameSql } from "@/server/organization/org-labels";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { REPORT_LIMITS, reportFiltersSchema, type ReportExportFormat, type ReportFilters, type ReportRunHistoryEntry, type ReportSavedView } from "@/lib/reports/types";

/**
 * Report library persistence (migration 0083: report_runs, report_favourites, report_saved_views) and the report
 * queries that have no owning module yet (employee master, headcount, audit trail). Every statement runs in tenantTx
 * with an explicit tenant_id filter (RLS is the backstop) and, for member data, the caller's membership_id.
 */

const likeOf = (search: string | undefined): string | null => {
  const text = (search ?? "").replace(/[%_\\]/g, "").trim().slice(0, REPORT_LIMITS.searchMax);
  return text ? `%${text}%` : null;
};

function filtersOf(value: unknown): ReportFilters {
  const parsed = reportFiltersSchema.safeParse(value ?? {});
  return parsed.success ? parsed.data : {};
}

const iso = (value: string | Date): string => (value instanceof Date ? value.toISOString() : new Date(value).toISOString());

export async function insertRun(access: Access, args: { reportId: string; kind: "run" | "export"; format: ReportExportFormat | null; filters: ReportFilters; rowCount: number; durationMs: number; requestId: string }): Promise<void> {
  const id = crypto.randomUUID();
  const action = args.kind === "run" ? "reports.run" : "reports.export";
  await tenantTx(access, [
    sqlClient`
      insert into report_runs (id, tenant_id, membership_id, report_id, kind, format, filters, row_count, duration_ms, request_id)
      values (${id}, ${access.tenantId}, ${access.context.membershipId}, ${args.reportId}, ${args.kind}, ${args.format},
        ${JSON.stringify(args.filters)}::jsonb, ${args.rowCount}, ${Math.max(0, Math.round(args.durationMs))}, ${uuidOrNull(args.requestId)}::uuid)`,
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, ${action}, 'report_run', ${id},
        ${args.reportId}, ${JSON.stringify({ reportId: args.reportId, format: args.format, rowCount: args.rowCount, filters: args.filters })}::jsonb,
        ${uuidOrNull(args.requestId)}::uuid)`,
  ]);
}

type RunRow = { id: string; report_id: string; kind: "run" | "export"; format: ReportExportFormat | null; filters: unknown; row_count: number; created_at: string | Date };

export async function selectRecentRuns(access: Access): Promise<ReportRunHistoryEntry[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id::text as id, report_id, kind, format, filters, row_count, created_at from report_runs
      where tenant_id = ${access.tenantId} and membership_id = ${access.context.membershipId}
      order by created_at desc limit ${REPORT_LIMITS.historyMax}`,
  ]);
  return (rows as RunRow[]).map((row) => ({ id: row.id, reportId: row.report_id, kind: row.kind, format: row.format, filters: filtersOf(row.filters), rowCount: Number(row.row_count), createdAt: iso(row.created_at) }));
}

export async function selectFavourites(access: Access): Promise<Set<string>> {
  const [rows] = await tenantTx(access, [
    sqlClient`select report_id from report_favourites where tenant_id = ${access.tenantId} and membership_id = ${access.context.membershipId}`,
  ]);
  return new Set((rows as Array<{ report_id: string }>).map((row) => row.report_id));
}

export async function setFavourite(access: Access, reportId: string, favourite: boolean): Promise<void> {
  await tenantTx(access, [
    favourite
      ? sqlClient`insert into report_favourites (tenant_id, membership_id, report_id) values (${access.tenantId}, ${access.context.membershipId}, ${reportId}) on conflict do nothing`
      : sqlClient`delete from report_favourites where tenant_id = ${access.tenantId} and membership_id = ${access.context.membershipId} and report_id = ${reportId}`,
  ]);
}

type ViewRow = { id: string; report_id: string; name: string; filters: unknown; updated_at: string | Date };
const toView = (row: ViewRow): ReportSavedView => ({ id: row.id, reportId: row.report_id, name: row.name, filters: filtersOf(row.filters), updatedAt: iso(row.updated_at) });

export async function selectViews(access: Access): Promise<ReportSavedView[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id::text as id, report_id, name, filters, updated_at from report_saved_views
      where tenant_id = ${access.tenantId} and membership_id = ${access.context.membershipId}
      order by updated_at desc limit 200`,
  ]);
  return (rows as ViewRow[]).map(toView);
}

export type SqlStatement = { text: string; params: unknown[] };

/** Upsert by (report, case-insensitive name): saving a view under an existing name replaces its filters. */
export function upsertViewStatement(tenantId: string, membershipId: string, args: { reportId: string; name: string; filters: ReportFilters }): SqlStatement {
  return {
    text: `
      insert into report_saved_views (tenant_id, membership_id, report_id, name, filters)
      values ($1::uuid, $2::uuid, $3, $4, $5::jsonb)
      on conflict (tenant_id, membership_id, report_id, lower(name))
      do update set filters = excluded.filters, name = excluded.name, updated_at = now()
      returning id::text as id, report_id, name, filters, updated_at`,
    params: [tenantId, membershipId, args.reportId, args.name, JSON.stringify(args.filters)],
  };
}

export async function upsertView(access: Access, args: { reportId: string; name: string; filters: ReportFilters }): Promise<ReportSavedView> {
  const statement = upsertViewStatement(access.tenantId, access.context.membershipId, args);
  const [rows] = await tenantTx(access, [sqlClient.query(statement.text, statement.params)]);
  const row = (rows as ViewRow[])[0];
  if (!row) throw new HttpError({ status: 409, code: "WORKFLOW_CONFLICT", message: "The view could not be saved. Try again." });
  return toView(row);
}

export async function deleteView(access: Access, id: string): Promise<boolean> {
  const [rows] = await tenantTx(access, [
    sqlClient`delete from report_saved_views where tenant_id = ${access.tenantId} and membership_id = ${access.context.membershipId} and id = ${id}::uuid returning id`,
  ]);
  return (rows as unknown[]).length > 0;
}

/* ---------- report queries without an owning module ---------- */

export type EmployeeMasterRow = {
  employee_code: string; employee_name: string; designation: string | null; department: string | null; location: string | null;
  legal_entity: string | null; category: string | null; status: string; joining_date: string | null; manager_name: string | null;
};

/** The employee-master queries (count + page) for a set of visible employees; exported so they can be run in tests. */
export function employeeMasterStatements(tenantId: string, args: { employeeIds: readonly string[]; filters: ReportFilters; limit: number; offset: number }): { count: SqlStatement; page: SqlStatement } {
  const f = args.filters;
  const params = [tenantId, [...args.employeeIds], f.legalEntityId ?? null, f.department ?? null, f.location ?? null, f.status ?? null, likeOf(f.search)];
  const where = `e.tenant_id = $1 and e.id = any($2::uuid[])
    and ($3::uuid is null or e.legal_entity_id = $3::uuid)
    and ($4::text is null or e.department = $4 or ${departmentNameSql("e")} = $4)
    and ($5::text is null or e.location = $5 or ${locationNameSql("e")} = $5)
    and ($6::text is null or e.status = $6)
    and ($7::text is null or (e.employee_code || ' ' || e.first_name || ' ' || e.last_name || ' ' || e.designation) ilike $7)`;
  return {
    count: { text: `select count(*)::int as total from employees e where ${where}`, params },
    page: {
      text: `
      select e.employee_code, trim(e.first_name || ' ' || e.last_name) as employee_name, e.designation,
             ${departmentNameSql("e")} as department, ${locationNameSql("e")} as location,
             le.legal_name as legal_entity, e.category, e.status, e.joining_date::text as joining_date,
             nullif(trim(coalesce(m.first_name, '') || ' ' || coalesce(m.last_name, '')), '') as manager_name
      from employees e
      left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
      left join employees m on m.tenant_id = e.tenant_id and m.id = e.manager_employee_id
      where ${where}
      order by e.employee_code
      limit ${Math.trunc(args.limit)} offset ${Math.trunc(args.offset)}`,
      params,
    },
  };
}

export async function selectEmployeeMaster(access: Access, args: { employeeIds: readonly string[]; filters: ReportFilters; limit: number; offset: number }): Promise<{ rows: EmployeeMasterRow[]; total: number }> {
  if (args.employeeIds.length === 0) return { rows: [], total: 0 };
  const { count, page } = employeeMasterStatements(access.tenantId, args);
  const [countRows, rows] = await tenantTx(access, [sqlClient.query(count.text, count.params), sqlClient.query(page.text, page.params)]);
  return { rows: rows as EmployeeMasterRow[], total: Number((countRows as Array<{ total: number }>)[0]?.total ?? 0) };
}

export type HeadcountRow = { department: string | null; location: string | null; active: number; on_notice: number; separated: number; total: number };

export function headcountStatement(tenantId: string, args: { employeeIds: readonly string[]; filters: ReportFilters }): SqlStatement {
  const f = args.filters;
  return {
    text: `
      select ${departmentNameSql("e")} as department, ${locationNameSql("e")} as location,
             count(*) filter (where e.status = 'active')::int as active,
             count(*) filter (where e.status in ('notice', 'on_notice', 'resigned'))::int as on_notice,
             count(*) filter (where e.status = 'separated')::int as separated,
             count(*)::int as total
      from employees e
      where e.tenant_id = $1 and e.id = any($2::uuid[])
        and ($3::uuid is null or e.legal_entity_id = $3::uuid)
        and ($4::text is null or e.department = $4 or ${departmentNameSql("e")} = $4)
        and ($5::text is null or e.location = $5 or ${locationNameSql("e")} = $5)
      group by 1, 2 order by 1, 2 limit 2000`,
    params: [tenantId, [...args.employeeIds], f.legalEntityId ?? null, f.department ?? null, f.location ?? null],
  };
}

export async function selectHeadcount(access: Access, args: { employeeIds: readonly string[]; filters: ReportFilters }): Promise<HeadcountRow[]> {
  if (args.employeeIds.length === 0) return [];
  const statement = headcountStatement(access.tenantId, args);
  const [rows] = await tenantTx(access, [sqlClient.query(statement.text, statement.params)]);
  return rows as HeadcountRow[];
}

export type AuditTrailRow = { occurred_at: string; action: string; entity_type: string | null; reason: string | null; actor: string | null };

/** Whose activity the caller may see (activityVisibility): visible actor user ids, and whether system/platform actions show. */
export type AuditActorScope = { userIds: readonly string[]; seesPlatformActions: boolean };

/**
 * Audit-trail queries (count + page). Both carry the activity-ladder actor predicate (ADR NEW_0018 amendment): a row is
 * returned only when its actor is visible to the caller, or it is a system/platform action and the caller may see those.
 * The actor is named from the employee record, else the user account; a system action has no actor (null).
 */
export function auditTrailStatements(tenantId: string, args: { filters: ReportFilters; actors: AuditActorScope; limit: number; offset: number }): { count: SqlStatement; page: SqlStatement } {
  const f = args.filters;
  const params = [tenantId, f.from ?? null, f.to ?? null, likeOf(f.search), [...args.actors.userIds], args.actors.seesPlatformActions];
  const filter = `a.tenant_id = $1
    and ($2::date is null or a.created_at >= $2::date)
    and ($3::date is null or a.created_at < ($3::date + 1))
    and ($4::text is null or (a.action || ' ' || coalesce(a.entity_type, '') || ' ' || coalesce(a.reason, '')) ilike $4)`;
  return {
    count: {
      text: `select count(*)::int as total from audit_events a
      where ${filter}
        and (a.actor_user_id = any($5::text[]) or ($6::boolean and (a.actor_user_id is null
          or a.action like 'platform.%' or not exists (select 1 from memberships pm where pm.tenant_id = a.tenant_id and pm.user_id = a.actor_user_id))))`,
      params,
    },
    page: {
      text: `
      select to_char(a.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as occurred_at, a.action, a.entity_type, a.reason,
             coalesce(nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), nullif(trim(u.name), '')) as actor
      from audit_events a
      left join memberships m on m.tenant_id = a.tenant_id and m.id = a.membership_id
      left join employees e on e.tenant_id = a.tenant_id and e.id = m.employee_id
      left join "user" u on u.id = a.actor_user_id
      where ${filter}
        and (a.actor_user_id = any($5::text[]) or ($6::boolean and (a.actor_user_id is null
          or a.action like 'platform.%' or not exists (select 1 from memberships pm where pm.tenant_id = a.tenant_id and pm.user_id = a.actor_user_id))))
      order by a.created_at desc, a.id desc
      limit ${Math.trunc(args.limit)} offset ${Math.trunc(args.offset)}`,
      params,
    },
  };
}

export async function selectAuditTrail(access: Access, args: { filters: ReportFilters; actors: AuditActorScope; limit: number; offset: number }): Promise<{ rows: AuditTrailRow[]; total: number }> {
  const { count, page } = auditTrailStatements(access.tenantId, args);
  const [countRows, rows] = await tenantTx(access, [sqlClient.query(count.text, count.params), sqlClient.query(page.text, page.params)]);
  return { rows: rows as AuditTrailRow[], total: Number((countRows as Array<{ total: number }>)[0]?.total ?? 0) };
}

/* ---------- attendance reports (attendance_days: the processed day ledger the Attendance screens read) ---------- */

/** Shift display name for a stored shift code (shift master `attributes.name`), else the stored code. */
const shiftNameSql = (alias: string, codeExpression: string): string =>
  `coalesce((select nullif(trim(sh.attributes->>'name'), '') from shifts sh
      where sh.tenant_id = ${alias}.tenant_id and sh.attributes->>'code' = ${codeExpression}
      order by sh.created_at asc limit 1), nullif(trim(${codeExpression}), ''))`;

export type AttendanceSummaryRow = {
  employee_code: string; employee_name: string | null; department: string | null; location: string | null;
  recorded_days: number; present_days: number; half_days: number; absent_days: number; leave_days: number;
  holiday_days: number; weekly_off_days: number; productive_minutes: number; overtime_minutes: number; gate_pass_minutes: number;
};

/** One row per visible employee for a date range: day counts by status, productive time, payable overtime and gate passes. */
export function attendanceSummaryStatement(tenantId: string, args: { employeeIds: readonly string[]; from: string; to: string; filters: ReportFilters }): SqlStatement {
  const f = args.filters;
  return {
    text: `
      select e.employee_code, nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), '') as employee_name,
             ${departmentNameSql("e")} as department, ${locationNameSql("e")} as location,
             count(d.id)::int as recorded_days,
             (count(d.id) filter (where d.status = 'present'))::int as present_days,
             (count(d.id) filter (where d.status = 'half_day'))::int as half_days,
             (count(d.id) filter (where d.status = 'absent'))::int as absent_days,
             (count(d.id) filter (where d.status = 'leave'))::int as leave_days,
             (count(d.id) filter (where d.status = 'holiday'))::int as holiday_days,
             (count(d.id) filter (where d.status = 'rest_day'))::int as weekly_off_days,
             coalesce(sum(d.productive_minutes), 0)::int as productive_minutes,
             coalesce(sum(d.payable_ot_minutes), 0)::int as overtime_minutes,
             coalesce(sum(d.credited_gate_pass_minutes), 0)::int as gate_pass_minutes
      from employees e
      left join attendance_days d on d.tenant_id = e.tenant_id and d.employee_id = e.id and d.attendance_date between $3::date and $4::date
      where e.tenant_id = $1 and e.id = any($2::uuid[])
        and ($5::text is null or e.department = $5 or ${departmentNameSql("e")} = $5)
        and ($6::text is null or e.location = $6 or ${locationNameSql("e")} = $6)
        and ($7::text is null or (e.employee_code || ' ' || e.first_name || ' ' || e.last_name) ilike $7)
      group by e.id
      order by e.employee_code
      limit 5000`,
    params: [tenantId, [...args.employeeIds], args.from, args.to, f.department ?? null, f.location ?? null, likeOf(f.search)],
  };
}

export async function selectAttendanceSummary(access: Access, args: { employeeIds: readonly string[]; from: string; to: string; filters: ReportFilters }): Promise<AttendanceSummaryRow[]> {
  if (args.employeeIds.length === 0) return [];
  const statement = attendanceSummaryStatement(access.tenantId, args);
  const [rows] = await tenantTx(access, [sqlClient.query(statement.text, statement.params)]);
  return rows as AttendanceSummaryRow[];
}

export type AttendanceDayRow = {
  attendance_date: string; employee_code: string; employee_name: string | null; department: string | null; shift: string | null;
  gross_span_minutes: number; break_minutes: number; productive_minutes: number; overtime_minutes: number; day_status: string;
};

/**
 * Day-level registers from attendance_days for visible employees in a date range: `breaks` keeps days with a recorded
 * break, `overtime` keeps days with payable overtime. Newest first; count + page so the run pages in SQL.
 */
export function attendanceDayStatements(tenantId: string, args: { kind: "breaks" | "overtime"; employeeIds: readonly string[]; from: string; to: string; filters: ReportFilters; limit: number; offset: number }): { count: SqlStatement; page: SqlStatement } {
  const f = args.filters;
  const params = [tenantId, [...args.employeeIds], args.from, args.to, f.department ?? null, f.location ?? null, likeOf(f.search)];
  const measure = args.kind === "breaks" ? "d.break_minutes > 0" : "d.payable_ot_minutes > 0";
  const where = `d.tenant_id = $1 and d.employee_id = any($2::uuid[]) and d.attendance_date between $3::date and $4::date and ${measure}
    and ($5::text is null or e.department = $5 or ${departmentNameSql("e")} = $5)
    and ($6::text is null or e.location = $6 or ${locationNameSql("e")} = $6)
    and ($7::text is null or (e.employee_code || ' ' || e.first_name || ' ' || e.last_name) ilike $7)`;
  const from = `from attendance_days d join employees e on e.tenant_id = d.tenant_id and e.id = d.employee_id`;
  return {
    count: { text: `select count(*)::int as total ${from} where ${where}`, params },
    page: {
      text: `
      select d.attendance_date::text as attendance_date, e.employee_code,
             nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), '') as employee_name,
             ${departmentNameSql("e")} as department, ${shiftNameSql("d", "coalesce(d.detected_shift, d.assigned_shift)")} as shift,
             d.gross_span_minutes, d.break_minutes, d.productive_minutes, d.payable_ot_minutes as overtime_minutes, d.status as day_status
      ${from}
      where ${where}
      order by d.attendance_date desc, e.employee_code
      limit ${Math.trunc(args.limit)} offset ${Math.trunc(args.offset)}`,
      params,
    },
  };
}

export async function selectAttendanceDays(access: Access, args: { kind: "breaks" | "overtime"; employeeIds: readonly string[]; from: string; to: string; filters: ReportFilters; limit: number; offset: number }): Promise<{ rows: AttendanceDayRow[]; total: number }> {
  if (args.employeeIds.length === 0) return { rows: [], total: 0 };
  const { count, page } = attendanceDayStatements(access.tenantId, args);
  const [countRows, rows] = await tenantTx(access, [sqlClient.query(count.text, count.params), sqlClient.query(page.text, page.params)]);
  return { rows: rows as AttendanceDayRow[], total: Number((countRows as Array<{ total: number }>)[0]?.total ?? 0) };
}

/** Shift master names for stored shift codes (one tenant-scoped read for a whole page of rows). */
export async function selectShiftNames(access: Access, codes: readonly string[]): Promise<Map<string, string>> {
  const wanted = [...new Set(codes.filter((code) => code.trim() !== ""))];
  if (wanted.length === 0) return new Map();
  const [rows] = await tenantTx(access, [
    sqlClient`select distinct on (attributes->>'code') attributes->>'code' as code, nullif(trim(attributes->>'name'), '') as name
      from shifts where tenant_id = ${access.tenantId} and attributes->>'code' = any(${wanted}::text[])
      order by attributes->>'code', created_at asc`,
  ]);
  return new Map((rows as Array<{ code: string; name: string | null }>).filter((row) => row.name).map((row) => [row.code, row.name as string]));
}

export type ReportLookups = { legalEntities: Array<{ id: string; name: string }>; departments: string[]; locations: string[] };

/** Filter choices: organisation unit names only (no personal data), from the tenant's own employees and legal entities. */
export async function selectLookups(access: Access): Promise<ReportLookups> {
  const [entities, departments, locations] = await tenantTx(access, [
    sqlClient`select id::text as id, legal_name as name from legal_entities where tenant_id = ${access.tenantId} and status = 'active' order by legal_name limit 200`,
    sqlClient.query(`select distinct ${departmentNameSql("e")} as name from employees e where e.tenant_id = $1 and e.department <> '' order by 1 limit 500`, [access.tenantId]),
    sqlClient.query(`select distinct ${locationNameSql("e")} as name from employees e where e.tenant_id = $1 and e.location <> '' order by 1 limit 500`, [access.tenantId]),
  ]);
  const names = (rows: unknown) => (rows as Array<{ name: string | null }>).map((row) => row.name).filter((name): name is string => Boolean(name));
  return { legalEntities: entities as Array<{ id: string; name: string }>, departments: names(departments), locations: names(locations) };
}
