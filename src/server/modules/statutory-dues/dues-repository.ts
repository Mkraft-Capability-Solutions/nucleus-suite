import "server-only";

import { sqlClient } from "@/lib/db/index";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { ALL_LINE_CODES, CHALLAN_KIND, COUNTED_RUN_STATUSES } from "./dues-rules";

/**
 * Tax & statutory dues — data access. Every statement runs through `tenantTx` and filters on `tenant_id`.
 *
 * The state of a line is the state of the employee's work location master (`locations.attributes.state`, matched by
 * the location code the employee record stores); the legal entity is the employee's, else the pay group's.
 */

export const PERIOD_LIMIT = 24;
const CALENDAR_LIMIT = 500;
const CHALLAN_LIMIT = 500;

export type LineRow = {
  code: string;
  legal_entity_id: string | null;
  legal_entity_name: string | null;
  state_code: string | null;
  currency: string;
  amount_minor: string | number;
  employees: string | number;
  runs: Array<{ id: string; status: string; scope: string }> | null;
};

export async function selectPeriods(access: Access): Promise<string[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select distinct period from payroll_runs
      where tenant_id = ${access.tenantId} and status = any(${COUNTED_RUN_STATUSES as string[]})
      order by period desc limit ${PERIOD_LIMIT}
    `,
  ]);
  return (rows as Array<{ period: string }>).map((row) => row.period);
}

export async function selectLineAggregates(access: Access, period: string): Promise<LineRow[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select l.attributes->>'code' as code,
        coalesce(e.legal_entity_id, pg.legal_entity_id) as legal_entity_id,
        le.legal_name as legal_entity_name,
        nullif(upper(trim(loc.attributes->>'state')), '') as state_code,
        coalesce(r.currency, 'INR') as currency,
        sum((l.attributes->>'amount_minor')::bigint)::text as amount_minor,
        count(distinct pre.employee_id) as employees,
        jsonb_agg(distinct jsonb_build_object('id', r.id, 'status', r.status, 'scope', r.scope)) as runs
      from payroll_lines l
      join payroll_run_employees pre on pre.tenant_id = l.tenant_id and pre.id = l.payroll_run_employee_id
      join payroll_runs r on r.tenant_id = pre.tenant_id and r.id = pre.payroll_run_id
      left join pay_groups pg on pg.tenant_id = r.tenant_id and pg.id = r.pay_group_id
      left join employees e on e.tenant_id = pre.tenant_id and e.id = pre.employee_id
      left join legal_entities le on le.tenant_id = r.tenant_id and le.id = coalesce(e.legal_entity_id, pg.legal_entity_id)
      left join lateral (
        select m.attributes from locations m
        where m.tenant_id = e.tenant_id and m.attributes->>'code' = e.location
        order by m.created_at asc limit 1
      ) loc on true
      where l.tenant_id = ${access.tenantId} and r.period = ${period}
        and r.status = any(${COUNTED_RUN_STATUSES as string[]})
        and l.attributes->>'code' = any(${ALL_LINE_CODES as string[]})
        and l.attributes ? 'amount_minor'
      group by 1, 2, 3, 4, 5
    `,
  ]);
  return rows as LineRow[];
}

export type CalendarRow = { id: string; legal_entity_id: string; attributes: Record<string, unknown> };

/** Obligation-calendar entries that can schedule a due of this period (tagged with it, or due in the next months). */
export async function selectCalendar(access: Access, period: string): Promise<CalendarRow[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id, legal_entity_id, attributes from compliance_calendar_items
      where tenant_id = ${access.tenantId} and record_status = 'active'
        and (attributes->>'period' = ${period}
          or (attributes->>'due_date' ~ '^\\d{4}-\\d{2}-\\d{2}$'
            and (attributes->>'due_date')::date >= to_date(${period} || '-01', 'YYYY-MM-DD')
            and (attributes->>'due_date')::date < to_date(${period} || '-01', 'YYYY-MM-DD') + interval '3 months'))
      order by attributes->>'due_date' asc nulls last
      limit ${CALENDAR_LIMIT}
    `,
  ]);
  return rows as CalendarRow[];
}

export type ChallanRow = { id: string; external_key: string; data: Record<string, unknown>; created_at: string | Date; updated_at: string | Date | null };

export async function selectChallans(access: Access, period: string): Promise<ChallanRow[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id, external_key, data, created_at, updated_at from vp_feature_records
      where tenant_id = ${access.tenantId} and kind = ${CHALLAN_KIND} and data->>'period' = ${period}
      order by created_at desc limit ${CHALLAN_LIMIT}
    `,
  ]);
  return rows as ChallanRow[];
}

export async function selectChallanByKey(access: Access, key: string): Promise<ChallanRow | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`select id, external_key, data, created_at, updated_at from vp_feature_records where tenant_id = ${access.tenantId} and kind = ${CHALLAN_KIND} and external_key = ${key} limit 1`,
  ]);
  return (rows as ChallanRow[])[0] ?? null;
}

export async function legalEntityExists(access: Access, legalEntityId: string): Promise<boolean> {
  const [rows] = await tenantTx(access, [sqlClient`select 1 from legal_entities where tenant_id = ${access.tenantId} and id = ${legalEntityId} limit 1`]);
  return (rows as unknown[]).length > 0;
}

/**
 * Upserts the challan for one due and writes the audit row (with the prior values) and the outbox event in the same
 * statement, so a correction is always traceable.
 */
export async function upsertChallan(
  access: Access,
  args: { key: string; paidOn: string; data: Record<string, unknown>; before: Record<string, unknown> | null; reason: string; requestId: string },
): Promise<string | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      with changed as (
        insert into vp_feature_records (tenant_id, kind, external_key, status, effective_on, data, created_by_membership_id)
        values (${access.tenantId}, ${CHALLAN_KIND}, ${args.key}, 'paid', ${args.paidOn}::date, ${JSON.stringify(args.data)}::jsonb, ${access.context.membershipId})
        on conflict (tenant_id, kind, external_key) where external_key is not null
        do update set status = excluded.status, effective_on = excluded.effective_on, data = excluded.data, updated_at = now()
        returning id
      ),
      audited as (
        insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, before, after, request_id)
        select ${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'compliance.statutory_challan_recorded', 'statutory_challan', id,
          ${args.reason}, ${args.before === null ? null : JSON.stringify(args.before)}::jsonb, ${JSON.stringify(args.data)}::jsonb, ${uuidOrNull(args.requestId)}::uuid
        from changed
      ),
      published as (
        insert into transactional_outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload)
        select ${access.tenantId}, 'compliance.statutory_challan.recorded', 'statutory_challan', id,
          ${JSON.stringify({ key: args.key, period: args.data.period, head: args.data.head })}::jsonb
        from changed
      )
      select id from changed
    `,
  ]);
  return (rows as Array<{ id: string }>)[0]?.id ?? null;
}

export async function selectMinorUnits(access: Access, currencies: readonly string[]): Promise<Record<string, number>> {
  if (currencies.length === 0) return {};
  const [rows] = await tenantTx(access, [
    sqlClient`select alpha_code, minor_units from currencies where alpha_code = any(${currencies as string[]})`,
  ]);
  return Object.fromEntries((rows as Array<{ alpha_code: string; minor_units: number }>).map((row) => [row.alpha_code, Number(row.minor_units)]));
}
