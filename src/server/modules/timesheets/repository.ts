import "server-only";

import { sqlClient } from "@/lib/db";
import { BILLING_TYPES, ENTRY_STATUSES, type BillingType, type EntryStatus, type TimesheetEntry } from "@/lib/timesheets/week";
import type { HistoryWeek, ProjectOption } from "@/lib/timesheets/api-types";
import { tenantTx, type Access } from "@/server/platform/access";

/**
 * Reads for the weekly timesheet. Time lives in `hrms_operation_records` (resource `timesheets`, parent = an
 * operational `projects` record); every query is tenant-scoped inside tenantTx and filtered by the caller's scope
 * (all / team = direct reports / self), so RLS is the backstop, not the filter. Writes go through the operational
 * workflow engine (src/server/workflows/operational-service.ts), which owns idempotency, history and audit.
 */

export type Scope = "all" | "team" | "self";
export type EmployeeName = { id: string; name: string; employeeCode: string | null };

type EntryRow = { id: string; version: number; status: string; employee_id: string; parent_id: string | null; data: Record<string, unknown> | null };

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const status = (value: string): EntryStatus => ((ENTRY_STATUSES as readonly string[]).includes(value) ? (value as EntryStatus) : "draft");
const billing = (value: unknown): BillingType => ((BILLING_TYPES as readonly unknown[]).includes(value) ? (value as BillingType) : "billable");

export function toEntry(row: EntryRow): TimesheetEntry | null {
  const data = row.data ?? {};
  const projectId = text(data.projectId) ?? row.parent_id;
  const workDate = text(data.workDate);
  const minutes = Number(data.minutes);
  if (!projectId || !workDate || !Number.isFinite(minutes)) return null;
  return {
    id: row.id,
    version: Number(row.version),
    status: status(row.status),
    employeeId: row.employee_id,
    projectId,
    workDate,
    minutes: Math.trunc(minutes),
    task: text(data.task) ?? "",
    billing: billing(data.billing),
    notes: text(data.notes),
  };
}

/** One employee's entries between two dates (inclusive). */
export async function readEmployeeWeek(access: Access, employeeId: string, from: string, to: string): Promise<TimesheetEntry[]> {
  const [rows] = await tenantTx(access, [sqlClient`
    select r.id::text as id, r.version, r.status, r.employee_id::text as employee_id, r.parent_id::text as parent_id, r.data
    from hrms_operation_records r
    where r.tenant_id = ${access.tenantId} and r.resource = 'timesheets' and r.employee_id = ${employeeId}::uuid
      and r.data->>'workDate' between ${from} and ${to}
    order by r.data->>'workDate', r.created_at, r.id
    limit 500`]);
  return (rows as EntryRow[]).map(toEntry).filter((entry): entry is TimesheetEntry => entry !== null);
}

/** Entries of everyone the caller may see for the week, the caller's own excluded (the team view). */
export async function readTeamWeek(access: Access, scope: Scope, from: string, to: string): Promise<TimesheetEntry[]> {
  const [rows] = await tenantTx(access, [sqlClient`
    select r.id::text as id, r.version, r.status, r.employee_id::text as employee_id, r.parent_id::text as parent_id, r.data
    from hrms_operation_records r
    where r.tenant_id = ${access.tenantId} and r.resource = 'timesheets' and r.employee_id is not null
      and r.employee_id is distinct from ${access.context.employeeId ?? null}::uuid
      and r.data->>'workDate' between ${from} and ${to}
      and r.status <> 'cancelled'
      and (${scope} = 'all' or (${scope} = 'team' and r.employee_id in (select e.id from employees e
        where e.tenant_id = ${access.tenantId} and e.manager_employee_id = ${access.context.employeeId ?? null}::uuid)))
    order by r.employee_id, r.data->>'workDate', r.id
    limit 3000`]);
  return (rows as EntryRow[]).map(toEntry).filter((entry): entry is TimesheetEntry => entry !== null);
}

/** Projects time can be booked to in the window: active, and running on at least one day of it. */
export async function readBookableProjects(access: Access, from: string, to: string): Promise<ProjectOption[]> {
  const [rows] = await tenantTx(access, [sqlClient`
    select r.id::text as id, r.data
    from hrms_operation_records r
    where r.tenant_id = ${access.tenantId} and r.resource = 'projects' and r.status = 'active'
      and coalesce(r.data->>'startDate', ${from}) <= ${to} and coalesce(r.data->>'endDate', ${to}) >= ${from}
    order by r.data->>'code', r.data->>'name'
    limit 200`]);
  return (rows as Array<{ id: string; data: Record<string, unknown> | null }>).map(projectOption);
}

/** Projects by id regardless of state: names for rows booked earlier, and the booking check on save. */
export async function readProjects(access: Access, ids: readonly string[]): Promise<Array<ProjectOption & { status: string }>> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const [rows] = await tenantTx(access, [sqlClient`
    select r.id::text as id, r.status, r.data from hrms_operation_records r
    where r.tenant_id = ${access.tenantId} and r.resource = 'projects' and r.id::text = any(${unique})`]);
  return (rows as Array<{ id: string; status: string; data: Record<string, unknown> | null }>).map((row) => ({ ...projectOption(row), status: row.status }));
}

function projectOption(row: { id: string; data: Record<string, unknown> | null }): ProjectOption {
  const data = row.data ?? {};
  return { id: row.id, code: text(data.code), name: text(data.name) ?? text(data.code) ?? row.id, client: text(data.client), startDate: text(data.startDate), endDate: text(data.endDate) };
}

/** Open task titles per project, offered as suggestions in the task field. */
export async function readTaskSuggestions(access: Access, projectIds: readonly string[]): Promise<Record<string, string[]>> {
  const unique = [...new Set(projectIds)];
  if (unique.length === 0) return {};
  const [rows] = await tenantTx(access, [sqlClient`
    select r.data->>'projectId' as project_id, r.data->>'title' as title
    from hrms_operation_records r
    where r.tenant_id = ${access.tenantId} and r.resource = 'tasks' and r.status not in ('cancelled', 'done')
      and r.data->>'projectId' = any(${unique})
    order by r.data->>'title'
    limit 500`]);
  const out: Record<string, string[]> = {};
  for (const row of rows as Array<{ project_id: string; title: string | null }>) {
    const title = text(row.title);
    if (!title) continue;
    const list = out[row.project_id] ?? [];
    if (!list.includes(title)) list.push(title);
    out[row.project_id] = list;
  }
  return out;
}

/** The employee's latest weeks with time booked (ISO weeks, Monday first). */
export async function readHistory(access: Access, employeeId: string, weeks: number): Promise<HistoryWeek[]> {
  const [rows] = await tenantTx(access, [sqlClient`
    select to_char(date_trunc('week', (r.data->>'workDate')::date), 'YYYY-MM-DD') as week_start,
      sum(case when r.status in ('cancelled', 'rejected') then 0 else (r.data->>'minutes')::int end)::int as total_minutes,
      sum(case when r.status in ('cancelled', 'rejected') or r.data->>'billing' <> 'billable' then 0 else (r.data->>'minutes')::int end)::int as billable_minutes,
      count(distinct case when r.status in ('cancelled', 'rejected') then null else r.data->>'workDate' end)::int as days_logged,
      array_agg(distinct r.status) as statuses
    from hrms_operation_records r
    where r.tenant_id = ${access.tenantId} and r.resource = 'timesheets' and r.employee_id = ${employeeId}::uuid
      and r.status <> 'cancelled' and r.data->>'workDate' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and r.data->>'minutes' ~ '^[0-9]{1,4}$'
    group by 1 order by 1 desc limit ${weeks}`]);
  return (rows as Array<{ week_start: string; total_minutes: number; billable_minutes: number; days_logged: number; statuses: string[] | null }>).map((row) => ({
    weekStart: row.week_start,
    totalMinutes: Number(row.total_minutes),
    billableMinutes: Number(row.billable_minutes),
    daysLogged: Number(row.days_logged),
    statuses: (row.statuses ?? []).map(status),
  }));
}

/** The latest approver comment (return / reject) per record. */
export async function readDecisionReasons(access: Access, recordIds: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(recordIds)];
  if (unique.length === 0) return new Map();
  const [rows] = await tenantTx(access, [sqlClient`
    select distinct on (e.record_id) e.record_id::text as record_id, e.reason
    from hrms_operation_events e
    where e.tenant_id = ${access.tenantId} and e.record_id::text = any(${unique}) and e.action in ('return', 'reject')
    order by e.record_id, e.created_at desc`]);
  return new Map((rows as Array<{ record_id: string; reason: string }>).map((row) => [row.record_id, row.reason]));
}

export async function readEmployeeNames(access: Access, ids: readonly string[]): Promise<EmployeeName[]> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const [rows] = await tenantTx(access, [sqlClient`
    select id::text as id, first_name, last_name, employee_code from employees
    where tenant_id = ${access.tenantId} and id::text = any(${unique})`]);
  return (rows as Array<{ id: string; first_name: string | null; last_name: string | null; employee_code: string | null }>).map((row) => ({
    id: row.id,
    name: [row.first_name, row.last_name].filter(Boolean).join(" ").trim() || row.employee_code || row.id,
    employeeCode: row.employee_code,
  }));
}
