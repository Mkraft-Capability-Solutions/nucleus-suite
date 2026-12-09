import "server-only";

import type { HrTodayView, PeopleMoment, RenewalItem } from "@/lib/cockpits/hr-operations-console-types";
import { enforce, tenantTx, type Access } from "@/server/platform/access";
import { statement } from "@/server/ops-modules/records";
import { activeCompanyFilter } from "@/server/organization/active-entity";

/**
 * S2 · the operational "today" picture: who is in, who is on leave, who has no attendance record, who joins this
 * week, who is serving notice, how complete the employee master is, what expires soon and this week's people
 * moments. Every figure is read from the tenant's own records in one transaction; nothing is estimated.
 */

/** Fields an employee record must carry to count as complete (the completeness KPI's definition). */
export const COMPLETENESS_FIELDS = ["work_email", "manager_employee_id", "date_of_birth", "pan_number", "uan", "bank_account_no", "emergency_contact_name"] as const;

/** Days ahead the renewals list looks (expired items are always listed). */
export const RENEWAL_HORIZON_DAYS = 90;

type EmployeeFacts = {
  id: string; name: string; status: string; joining_date: string; date_of_birth: string | null; probation_end_date: string | null;
  filled: number; attendance_status: string | null; on_leave: boolean; leave_ends: string | null;
};

const MS_PER_DAY = 86_400_000;
const dayNumber = (iso: string) => Math.floor(Date.parse(`${iso.slice(0, 10)}T00:00:00.000Z`) / MS_PER_DAY);

/** Week window Monday..Sunday containing `today`. */
export function weekWindow(today: string): { start: string; end: string } {
  const date = new Date(`${today}T00:00:00.000Z`);
  const offset = (date.getUTCDay() + 6) % 7;
  const start = new Date(date.getTime() - offset * MS_PER_DAY);
  const end = new Date(start.getTime() + 6 * MS_PER_DAY);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
}

/** Next occurrence of an annual date (birthday / anniversary) on or after `today`, as days from today. */
export function daysToAnniversary(dateIso: string, today: string): number {
  const base = new Date(`${today}T00:00:00.000Z`);
  const month = Number(dateIso.slice(5, 7)) - 1;
  const day = Number(dateIso.slice(8, 10));
  let next = Date.UTC(base.getUTCFullYear(), month, day);
  if (next < base.getTime()) next = Date.UTC(base.getUTCFullYear() + 1, month, day);
  return Math.round((next - base.getTime()) / MS_PER_DAY);
}

/** Pure summary of the employee facts (unit-tested). */
export function summariseToday(rows: readonly EmployeeFacts[], today: string): Pick<HrTodayView, "presentToday" | "onLeaveToday" | "absentNoRecord" | "activeHeadcount" | "joiningThisWeek" | "completenessPercent" | "moments"> {
  const active = rows.filter((row) => row.status === "active" || row.status === "on_leave");
  const presentToday = active.filter((row) => row.attendance_status === "present" || row.attendance_status === "half_day").length;
  const onLeaveToday = active.filter((row) => row.on_leave || row.attendance_status === "leave").length;
  const absentNoRecord = active.filter((row) => !row.on_leave && (row.attendance_status === null || row.attendance_status === "absent")).length;
  const week = weekWindow(today);
  const joiningThisWeek = rows.filter((row) => row.joining_date >= week.start && row.joining_date <= week.end).length;
  const completenessPercent = active.length === 0
    ? null
    : Math.round((active.reduce((total, row) => total + row.filled, 0) / (active.length * COMPLETENESS_FIELDS.length)) * 1000) / 10;

  const moments: PeopleMoment[] = [];
  const todayNumber = dayNumber(today);
  for (const row of active) {
    if (row.date_of_birth) {
      const days = daysToAnniversary(row.date_of_birth, today);
      if (days <= 6) moments.push({ kind: "birthday", name: row.name, date: new Date((todayNumber + days) * MS_PER_DAY).toISOString().slice(0, 10), years: null });
    }
    if (row.joining_date.slice(0, 4) < today.slice(0, 4) || dayNumber(row.joining_date) < todayNumber - 300) {
      const days = daysToAnniversary(row.joining_date, today);
      const at = new Date((todayNumber + days) * MS_PER_DAY).toISOString().slice(0, 10);
      const years = Number(at.slice(0, 4)) - Number(row.joining_date.slice(0, 4));
      if (days <= 6 && years >= 1) moments.push({ kind: "anniversary", name: row.name, date: at, years });
    }
    if (row.probation_end_date) {
      const delta = dayNumber(row.probation_end_date) - todayNumber;
      if (delta >= 0 && delta <= 6) moments.push({ kind: "confirmation", name: row.name, date: row.probation_end_date.slice(0, 10), years: null });
    }
    if (row.leave_ends) {
      const back = dayNumber(row.leave_ends) + 1 - todayNumber;
      if (back >= 0 && back <= 6) moments.push({ kind: "return", name: row.name, date: new Date((dayNumber(row.leave_ends) + 1) * MS_PER_DAY).toISOString().slice(0, 10), years: null });
    }
  }
  moments.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
  return { presentToday, onLeaveToday, absentNoRecord, activeHeadcount: active.length, joiningThisWeek, completenessPercent, moments };
}

export async function loadHrToday(access: Access, today: string): Promise<HrTodayView> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const filledExpression = COMPLETENESS_FIELDS.map((field) => `(case when e.${field} is null then 0 else 1 end)`).join(" + ");
  // $3: the company chosen in the header switcher and the companies below it; null for the whole organisation.
  const companies = await activeCompanyFilter(access);
  const inScope = "($3::uuid[] is null or e.legal_entity_id = any($3::uuid[]))";
  const [employees, notice, renewals, anomalies] = await tenantTx(access, [
    statement(`
      select e.id::text as id, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as name, coalesce(e.status, 'active') as status,
             e.joining_date::text as joining_date, e.date_of_birth::text as date_of_birth, e.probation_end_date::text as probation_end_date,
             (${filledExpression})::int as filled,
             (select a.status from attendance_days a where a.tenant_id = e.tenant_id and a.employee_id = e.id and a.attendance_date = $2::date limit 1) as attendance_status,
             exists (select 1 from leave_requests l where l.tenant_id = e.tenant_id and l.employee_id = e.id and l.status = 'approved' and $2::date between l.starts_on and l.ends_on) as on_leave,
             (select max(l.ends_on)::text from leave_requests l where l.tenant_id = e.tenant_id and l.employee_id = e.id and l.status = 'approved'
               and l.ends_on between $2::date - 1 and $2::date + 6) as leave_ends
        from employees e where e.tenant_id = $1 and ${inScope}`, [access.tenantId, today, companies]),
    statement(`
      select count(*)::int as n from offboarding_cases oc
       where oc.tenant_id = $1 and (oc.attributes->>'last_working_day')::date >= $2::date
         and coalesce(oc.attributes->>'status', '') not in ('withdrawn', 'cancelled')`, [access.tenantId, today]),
    statement(`
      select * from (
        select 'visa' as kind, trim(e.first_name || ' ' || e.last_name) as subject, e.visa_type as detail, e.visa_expiry_date::text as expires_on
          from employees e where e.tenant_id = $1 and ${inScope.replaceAll("$3", "$4")} and e.visa_expiry_date is not null and coalesce(e.status, 'active') <> 'separated'
        union all
        select 'work_permit', trim(e.first_name || ' ' || e.last_name), e.work_permit_number, e.work_permit_expiry_date::text
          from employees e where e.tenant_id = $1 and ${inScope.replaceAll("$3", "$4")} and e.work_permit_expiry_date is not null and coalesce(e.status, 'active') <> 'separated'
        union all
        select 'document', coalesce(nullif(trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')), ''), d.attributes->>'title', d.attributes->>'name'),
               coalesce(d.attributes->>'document_type', d.attributes->>'category', d.attributes->>'title'), x.attributes->>'expires_on'
          from document_expiries x
          join documents d on d.tenant_id = x.tenant_id and d.id = x.document_id
          left join employees e on e.tenant_id = d.tenant_id and e.id::text = d.attributes->>'employee_id'
         where x.tenant_id = $1 and x.attributes->>'expires_on' is not null
      ) r where r.expires_on::date <= $2::date + $3::int order by r.expires_on limit 12`, [access.tenantId, today, RENEWAL_HORIZON_DAYS, companies]),
    statement(`
      select
        (select count(*)::int from payroll_anomalies where tenant_id = $1 and status = 'open') as payroll_open,
        (select count(*)::int from payroll_anomalies where tenant_id = $1 and status = 'open' and lower(severity) in ('high', 'critical')) as payroll_high,
        (select count(*)::int from attendance_exceptions where tenant_id = $1 and coalesce(attributes->>'status', record_status) in ('active', 'open', 'pending')) as attendance_exception,
        (select count(*)::int from (
           select employee_id from attendance_days where tenant_id = $1 and attendance_date between $2::date - 6 and $2::date and status = 'absent'
            group by employee_id having count(*) >= 3) streak) as absence_streak,
        (select count(*)::int from leave_requests where tenant_id = $1 and (status like 'pending%' or status in ('submitted', 'requested'))
            and starts_on between $2::date and $2::date + 2) as leave_undecided_soon`, [access.tenantId, today]),
  ]);
  const summary = summariseToday(employees as EmployeeFacts[], today);
  const todayNumber = dayNumber(today);
  const renewalItems: RenewalItem[] = (renewals as Array<{ kind: RenewalItem["kind"]; subject: string | null; detail: string | null; expires_on: string }>).map((row) => ({
    kind: row.kind,
    subject: row.subject ?? "",
    detail: row.detail,
    expiresOn: row.expires_on.slice(0, 10),
    daysLeft: dayNumber(row.expires_on) - todayNumber,
  }));
  const counts = (anomalies as Array<Record<HrTodayView["anomalies"][number]["kind"], number>>)[0];
  const kinds: Array<HrTodayView["anomalies"][number]["kind"]> = ["payroll_high", "payroll_open", "attendance_exception", "absence_streak", "leave_undecided_soon"];
  return {
    ...summary,
    exitsInNotice: (notice as Array<{ n: number }>)[0]?.n ?? 0,
    renewals: renewalItems,
    anomalies: kinds.map((kind) => ({ kind, count: Number(counts?.[kind] ?? 0) })),
  };
}
