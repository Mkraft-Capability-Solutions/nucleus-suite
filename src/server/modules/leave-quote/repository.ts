import "server-only";

import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";
import { leavePolicyStatement, ledgerMovementsStatement, overlappingRequestsStatement, pendingDaysStatement } from "@/server/leave/request-guards";
import type { QuotePolicyConfiguration } from "./policy";

/** How many overlapping requests a quote lists; one is enough to block, a few give the person context. */
export const QUOTE_OVERLAP_LIMIT = 5;

export type QuoteFacts = {
  workWeek: string | null;
  timezone: string | null;
  holidays: Array<{ date: string; name: string }>;
  policy: { code: string | null; configuration: QuotePolicyConfiguration } | null;
  overlaps: Array<{ id: string; leave_type: string; starts_on: string; ends_on: string; status: string }>;
  ledger: Array<{ transactionType: string | null; days: number }>;
  pendingDays: number;
};

/**
 * Holidays observed at the employee's location: "ALL" or a comma-separated list of location codes on each holiday
 * (the same applicability the plant calendars use). The employee's location may be stored as a code or a name.
 */
const HOLIDAYS_FOR_EMPLOYEE = `with emp as (
    select coalesce(l.attributes->>'code', e.location) as location_code
      from employees e
      left join locations l on l.tenant_id = e.tenant_id and l.record_status = 'active'
        and (l.attributes->>'code' = e.location or lower(l.attributes->>'name') = lower(e.location))
      where e.tenant_id = $1 and e.id = $2::uuid
      limit 1
  )
  select h.attributes->>'holiday_date' as date, coalesce(h.attributes->>'name', '') as name
    from holidays h
    where h.tenant_id = $1 and h.record_status = 'active'
      and h.attributes->>'holiday_date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      and h.attributes->>'holiday_date' between $3 and $4
      and (upper(coalesce(h.attributes->>'applicable_locations', 'ALL')) = 'ALL'
           or upper(trim(coalesce((select location_code from emp), ''))) = any(
                string_to_array(upper(replace(coalesce(h.attributes->>'applicable_locations', ''), ' ', '')), ',')))
    order by 1 asc
    limit 400`;

export async function readQuoteFacts(access: Access, employeeId: string, leaveType: string, startsOn: string, endsOn: string): Promise<QuoteFacts> {
  const [settingsRows, holidayRows, policyRows, overlapRows, ledgerRows, pendingRows] = await tenantTx(access, [
    sqlClient.query(
      `select s.settings->>'workWeek' as work_week, s.timezone from tenant_settings s where s.tenant_id = $1 limit 1`,
      [access.tenantId],
    ),
    sqlClient.query(HOLIDAYS_FOR_EMPLOYEE, [access.tenantId, employeeId, startsOn, endsOn]),
    leavePolicyStatement(access.tenantId, leaveType, startsOn),
    overlappingRequestsStatement(access.tenantId, employeeId, startsOn, endsOn, QUOTE_OVERLAP_LIMIT),
    ledgerMovementsStatement(access.tenantId, employeeId, leaveType),
    pendingDaysStatement(access.tenantId, employeeId, leaveType),
  ]);
  const settings = (settingsRows as Array<{ work_week: string | null; timezone: string | null }>)[0];
  const policy = (policyRows as Array<{ code: string | null; configuration: QuotePolicyConfiguration | null }>)[0];
  return {
    workWeek: settings?.work_week ?? null,
    timezone: settings?.timezone ?? null,
    holidays: holidayRows as Array<{ date: string; name: string }>,
    policy: policy ? { code: policy.code, configuration: policy.configuration ?? {} } : null,
    overlaps: overlapRows as QuoteFacts["overlaps"],
    ledger: ledgerRows as QuoteFacts["ledger"],
    pendingDays: Number((pendingRows as Array<{ days: number }>)[0]?.days) || 0,
  };
}

/**
 * Holidays observed at the employee's location in a window, soonest first (the apply form's "upcoming holidays"). A date
 * listed by two holiday calendars appears once.
 */
export async function readUpcomingHolidays(access: Access, employeeId: string, from: string, to: string, limit: number): Promise<Array<{ date: string; name: string }>> {
  const [rows] = await tenantTx(access, [sqlClient.query(`select distinct date, name from (${HOLIDAYS_FOR_EMPLOYEE}) upcoming order by date asc, name asc limit $5`, [access.tenantId, employeeId, from, to, limit])]);
  return rows as Array<{ date: string; name: string }>;
}
