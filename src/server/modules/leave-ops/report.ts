import "server-only";

import { sqlClient } from "@/lib/db/index";
import { enforce, tenantTx, type Access } from "@/server/platform/access";
import { ownScope } from "@/server/leave/workspace";
import type { LeaveReport, LeaveReportBucket } from "@/lib/leave/leave-report";

/**
 * Leave report: days of leave per month, split into approved / pending / rejected, and the approved days per leave
 * type, for the last N months. Read from leave_requests inside the tenant; a member who does not act for others
 * sees only their own requests (same scope as the leave register).
 */

export const LEAVE_REPORT_DEFAULT_MONTHS = 6;
export const LEAVE_REPORT_MAX_MONTHS = 24;


const BUCKET_SQL = `case when r.status = 'approved' then 'approved'
  when r.status like 'pending%' then 'pending'
  when r.status in ('rejected', 'cancelled', 'withdrawn') then 'rejected' else null end`;

type MonthRow = { month: string; bucket: LeaveReportBucket | null; days: string | number; requests: number };
type TypeRow = { leave_type: string; name: string | null; days: string | number; requests: number };
type TotalRow = { employees: number; requests: number };

const num = (value: string | number | null | undefined) => Math.round(Number(value ?? 0) * 100) / 100;

export function clampMonths(value: number | null | undefined): number {
  if (!Number.isFinite(value) || !value) return LEAVE_REPORT_DEFAULT_MONTHS;
  return Math.min(LEAVE_REPORT_MAX_MONTHS, Math.max(1, Math.trunc(value)));
}

/** Builds the month grid so months without leave appear as zero rather than disappearing from the axis. */
export function monthGrid(today: Date, months: number): string[] {
  const out: string[] = [];
  for (let i = months - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - i, 1));
    out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  return out;
}

export function shapeReport(grid: string[], scope: LeaveReport["scope"], monthRows: MonthRow[], typeRows: TypeRow[], total: TotalRow | undefined): LeaveReport {
  const byMonth = new Map(grid.map((month) => [month, { month, approved: 0, pending: 0, rejected: 0, requests: 0 }]));
  for (const row of monthRows) {
    const entry = byMonth.get(row.month);
    if (!entry || !row.bucket) continue;
    entry[row.bucket] = num(entry[row.bucket] + num(row.days));
    entry.requests += Number(row.requests);
  }
  const months = [...byMonth.values()];
  const sum = (key: LeaveReportBucket) => num(months.reduce((acc, m) => acc + m[key], 0));
  const last = grid.at(-1) ?? "";
  const [y, m] = last.split("-").map(Number);
  return {
    from: `${grid[0] ?? ""}-01`,
    to: y && m ? new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) : "",
    scope,
    months,
    types: typeRows.map((row) => ({ leaveType: row.leave_type, name: row.name || row.leave_type, days: num(row.days), requests: Number(row.requests) })),
    totals: { approvedDays: sum("approved"), pendingDays: sum("pending"), rejectedDays: sum("rejected"), requests: Number(total?.requests ?? 0), employees: Number(total?.employees ?? 0) },
  };
}

export async function leaveReport(access: Access, args: { months?: number | null; today?: Date } = {}): Promise<LeaveReport> {
  enforce(access.context, "leave.read", { tenantId: access.tenantId });
  const months = clampMonths(args.months);
  const grid = monthGrid(args.today ?? new Date(), months);
  const from = `${grid[0]}-01`;
  const employeeId = ownScope(access);
  const where = `r.tenant_id = $1 and r.starts_on >= $2::date and r.starts_on < ($2::date + make_interval(months => $3::int))
    and ($4::text is null or r.employee_id::text = $4)`;
  const params = [access.tenantId, from, months, employeeId];
  const [monthRows, typeRows, totalRows] = await tenantTx(access, [
    sqlClient.query(
      `select to_char(r.starts_on, 'YYYY-MM') as month, ${BUCKET_SQL} as bucket,
              sum(r.requested_days) as days, count(*)::int as requests
         from leave_requests r where ${where} group by 1, 2`,
      params,
    ),
    sqlClient.query(
      `select coalesce(r.leave_type, '') as leave_type, max(lt.attributes->>'name') as name,
              sum(r.requested_days) as days, count(*)::int as requests
         from leave_requests r
         left join leave_types lt on lt.tenant_id = r.tenant_id and lt.id = r.leave_type_id
        where ${where} and r.status = 'approved'
        group by 1 order by days desc, 1`,
      params,
    ),
    sqlClient.query(`select count(distinct r.employee_id)::int as employees, count(*)::int as requests from leave_requests r where ${where}`, params),
  ]) as [MonthRow[], TypeRow[], TotalRow[]];
  return shapeReport(grid, employeeId ? "self" : "tenant", monthRows, typeRows, totalRows[0]);
}

