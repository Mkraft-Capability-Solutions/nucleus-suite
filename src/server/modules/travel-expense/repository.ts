import "server-only";

import { sqlClient } from "@/lib/db";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";

/**
 * SQL for the travel & expense desk. Records are the existing operational records (`hrms_operation_records`,
 * resources `travel` and `expenses`) and their event log (`hrms_operation_events`, which also stores the
 * Idempotency-Key, fingerprint and replayable response). Every statement runs through `tenantTx`, carries an
 * explicit `tenant_id` filter (RLS is the backstop), and every write takes the same tenant-local advisory lock
 * as the generic operational engine, so desk writes and engine writes never interleave.
 */

export type Resource = "travel" | "expenses";

export type RecordRow = {
  id: string;
  status: string;
  version: number;
  employee_id: string | null;
  parent_id: string | null;
  data: Record<string, unknown>;
  created_at: string;
  updated_at: string;
  created_by_membership_id: string;
  employee_code: string | null;
  employee_name: string | null;
  employee_manager_id: string | null;
  entity_currency: string | null;
};

export type EmployeeRow = { id: string; employee_code: string; name: string; manager_employee_id: string | null; currency: string | null; status: string | null };

export type Statement = ReturnType<typeof sqlClient>;

/** Upper bound on any one list read; lists are paged on top of it. */
export const LIST_LIMIT = 100;

function lockStatement(access: Access): Statement {
  return sqlClient`select pg_advisory_xact_lock(hashtextextended(${"hrms.operations:" + access.tenantId}, 0))`;
}

export async function loadSettings(access: Access): Promise<{ policy: unknown; tenantCurrency: string | null }> {
  const [rows] = await tenantTx(access, [
    sqlClient`select settings->'travel_expense_policy' as policy, currency from tenant_settings where tenant_id = ${access.tenantId} limit 1`,
  ]);
  const row = (rows as Array<{ policy: unknown; currency: string | null }>)[0];
  return { policy: row?.policy ?? null, tenantCurrency: row?.currency ?? null };
}

export async function findEmployee(access: Access, employeeId: string): Promise<EmployeeRow | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select e.id, e.employee_code, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as name, e.manager_employee_id,
             coalesce(le.currency_code, e.currency) as currency, e.status
      from employees e left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
      where e.tenant_id = ${access.tenantId} and e.id = ${employeeId} limit 1
    `,
  ]);
  return (rows as EmployeeRow[])[0] ?? null;
}

/**
 * One page of records for a view. `mine` = the caller's own; `approvals` = records waiting on a decision the
 * caller could take (narrowed again per record by the rule engine); `finance` = the tenant-wide register.
 */
export async function listRecords(access: Access, args: {
  resource: Resource; view: "mine" | "approvals" | "finance"; employeeId: string | null; approveAll: boolean;
  status: string | null; parentId: string | null; limit: number; offset: number;
}): Promise<RecordRow[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select r.id, r.status, r.version, r.employee_id, r.parent_id, r.data, r.created_at, r.updated_at, r.created_by_membership_id,
             e.employee_code, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as employee_name,
             e.manager_employee_id as employee_manager_id, coalesce(le.currency_code, e.currency) as entity_currency
      from hrms_operation_records r
      left join employees e on e.tenant_id = r.tenant_id and e.id = r.employee_id
      left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
      where r.tenant_id = ${access.tenantId} and r.resource = ${args.resource}
        and (
          (${args.view} = 'mine' and r.employee_id = ${args.employeeId}::uuid)
          or (${args.view} = 'approvals' and r.status in ('submitted', 'manager_approved')
              and r.created_by_membership_id <> ${access.context.membershipId}
              and r.employee_id is distinct from ${args.employeeId}::uuid
              and (${args.approveAll}::boolean or (r.status = 'submitted' and e.manager_employee_id = ${args.employeeId}::uuid)))
          or (${args.view} = 'finance' and ${args.approveAll}::boolean)
        )
        and (${args.status}::text is null or r.status = ${args.status})
        and (${args.parentId}::uuid is null or r.parent_id = ${args.parentId}::uuid)
      order by r.created_at desc, r.id desc
      limit ${args.limit + 1} offset ${args.offset}
    `,
  ]);
  return rows as RecordRow[];
}

/** Finance register read for the CSV export (bounded; the export says when it was cut). */
export async function listForExport(access: Access, args: { resource: Resource; status: string | null; from: string | null; to: string | null; limit: number }): Promise<RecordRow[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select r.id, r.status, r.version, r.employee_id, r.parent_id, r.data, r.created_at, r.updated_at, r.created_by_membership_id,
             e.employee_code, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as employee_name,
             e.manager_employee_id as employee_manager_id, coalesce(le.currency_code, e.currency) as entity_currency
      from hrms_operation_records r
      left join employees e on e.tenant_id = r.tenant_id and e.id = r.employee_id
      left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
      where r.tenant_id = ${access.tenantId} and r.resource = ${args.resource}
        and (${args.status}::text is null or r.status = ${args.status})
        and (${args.from}::date is null or r.created_at >= ${args.from}::date)
        and (${args.to}::date is null or r.created_at < (${args.to}::date + 1))
      order by r.created_at desc, r.id desc
      limit ${args.limit}
    `,
  ]);
  return rows as RecordRow[];
}

export async function getRecord(access: Access, resource: Resource, id: string): Promise<RecordRow | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select r.id, r.status, r.version, r.employee_id, r.parent_id, r.data, r.created_at, r.updated_at, r.created_by_membership_id,
             e.employee_code, trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as employee_name,
             e.manager_employee_id as employee_manager_id, coalesce(le.currency_code, e.currency) as entity_currency
      from hrms_operation_records r
      left join employees e on e.tenant_id = r.tenant_id and e.id = r.employee_id
      left join legal_entities le on le.tenant_id = e.tenant_id and le.id = e.legal_entity_id
      where r.tenant_id = ${access.tenantId} and r.resource = ${resource} and r.id = ${id} limit 1
    `,
  ]);
  return (rows as RecordRow[])[0] ?? null;
}

/** Claims raised against one trip, with what was claimed and what was passed. */
export async function linkedClaims(access: Access, travelIds: readonly string[]): Promise<Array<{ id: string; parent_id: string; status: string; amount_minor: number | string; approved_minor: number | string | null }>> {
  if (travelIds.length === 0) return [];
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id, parent_id, status, coalesce((data->>'amountMinor')::bigint, 0) as amount_minor, (data->>'approvedAmountMinor')::bigint as approved_minor
      from hrms_operation_records
      where tenant_id = ${access.tenantId} and resource = 'expenses' and parent_id = any(${travelIds as string[]}::uuid[])
    `,
  ]);
  return rows as Array<{ id: string; parent_id: string; status: string; amount_minor: number | string; approved_minor: number | string | null }>;
}

/** Earlier claim lines (or single-line claims) using any of these bill numbers, outside rejected/cancelled claims. */
export async function billsInUse(access: Access, bills: readonly string[], excludeId: string | null): Promise<Array<{ id: string; bill: string; category: string; expense_date: string | null }>> {
  if (bills.length === 0) return [];
  const [rows] = await tenantTx(access, [
    sqlClient`
      select r.id, l->>'billNumber' as bill, l->>'category' as category, l->>'expenseDate' as expense_date
      from hrms_operation_records r cross join lateral jsonb_array_elements(case when jsonb_typeof(r.data->'lines') = 'array' then r.data->'lines' else '[]'::jsonb end) l
      where r.tenant_id = ${access.tenantId} and r.resource = 'expenses' and r.status not in ('rejected', 'cancelled')
        and (${excludeId}::uuid is null or r.id <> ${excludeId}::uuid) and l->>'billNumber' = any(${bills as string[]}::text[])
      union all
      select r.id, r.data->>'billNumber', r.data->>'category', r.data->>'expenseDate'
      from hrms_operation_records r
      where r.tenant_id = ${access.tenantId} and r.resource = 'expenses' and r.status not in ('rejected', 'cancelled')
        and jsonb_typeof(r.data->'lines') is distinct from 'array'
        and (${excludeId}::uuid is null or r.id <> ${excludeId}::uuid) and r.data->>'billNumber' = any(${bills as string[]}::text[])
    `,
  ]);
  return rows as Array<{ id: string; bill: string; category: string; expense_date: string | null }>;
}

export async function receiptsOwnedBy(access: Access, ids: readonly string[]): Promise<Array<{ id: string; employee_id: string | null }>> {
  if (ids.length === 0) return [];
  const [rows] = await tenantTx(access, [
    sqlClient`select id, employee_id from documents where tenant_id = ${access.tenantId} and id = any(${ids as string[]}::uuid[])`,
  ]);
  return rows as Array<{ id: string; employee_id: string | null }>;
}

export type PriorEvent = { fingerprint: string; response: Record<string, unknown>; actor_membership_id: string };

export async function findEvent(access: Access, key: string): Promise<PriorEvent | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`select fingerprint, response, actor_membership_id from hrms_operation_events where tenant_id = ${access.tenantId} and idempotency_key = ${key} limit 1`,
  ]);
  return (rows as PriorEvent[])[0] ?? null;
}

export async function payrollRunStatuses(access: Access, period: string): Promise<string[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`select status from payroll_runs where tenant_id = ${access.tenantId} and period = ${period}`,
  ]);
  return (rows as Array<{ status: string }>).map((row) => row.status);
}

type WriteCommon = {
  resource: Resource; id: string; action: string; reason: string; key: string; fingerprint: string;
  requestId: string; eventType: string; outboxPayload: Record<string, unknown>;
};

/** Insert a new record with its first event, audit row and outbox event, in one transaction. */
export async function insertRecord(access: Access, args: WriteCommon & { employeeId: string; parentId: string | null; status: string; data: Record<string, unknown> }): Promise<void> {
  await tenantTx(access, [
    lockStatement(access),
    sqlClient`
      with created as (
        insert into hrms_operation_records (id, tenant_id, resource, data, status, version, employee_id, parent_id, created_by_membership_id)
        values (${args.id}, ${access.tenantId}, ${args.resource}, ${JSON.stringify(args.data)}::jsonb, ${args.status}, 1, ${args.employeeId}, ${args.parentId}, ${access.context.membershipId})
        returning id, status, version, data
      ), logged as (
        insert into hrms_operation_events (tenant_id, record_id, actor_membership_id, action, reason, idempotency_key, fingerprint, response)
        select ${access.tenantId}, id, ${access.context.membershipId}, ${args.action}, ${args.reason}, ${args.key}, ${args.fingerprint},
               data || jsonb_build_object('id', id, 'status', status, 'version', version)
        from created
      ), audited as (
        insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
        select ${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, ${`travel_expense.${args.resource}.${args.action}`}, 'hrms_operation', id::text,
               ${args.reason}, jsonb_build_object('status', status, 'version', version), ${uuidOrNull(args.requestId)}::uuid
        from created
      )
      insert into transactional_outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key)
      select ${access.tenantId}, ${args.eventType}, ${`hrms_operation.${args.resource}`}, id, ${JSON.stringify(args.outboxPayload)}::jsonb, ${`te-${args.key}`}
      from created
      on conflict do nothing
    `,
  ]);
}

export type PayrollPosting = { employeeId: string; payPeriodId: string; payComponentId: string; component: string; amountMinor: number; sourceId: string; note: string };

/**
 * Apply one guarded transition in one transaction. The update matches only the expected version and an allowed
 * source state; the event, audit row and outbox event are written from the update's own result, so a refused
 * update writes nothing. An optional payroll posting adds to the period's input for its component exactly once
 * per source record, and only when this request's event was written.
 */
export async function applyTransition(access: Access, args: WriteCommon & {
  version: number; from: readonly string[]; to: string; patch: Record<string, unknown>; replaceData: Record<string, unknown> | null;
  before: Record<string, unknown>; posting: PayrollPosting | null;
}): Promise<boolean> {
  const statements: Statement[] = [
    lockStatement(access),
    sqlClient`
      with changed as (
        update hrms_operation_records
        set data = coalesce(${args.replaceData === null ? null : JSON.stringify(args.replaceData)}::jsonb, data) || ${JSON.stringify(args.patch)}::jsonb,
            status = ${args.to}, version = version + 1, updated_at = now()
        where tenant_id = ${access.tenantId} and resource = ${args.resource} and id = ${args.id} and version = ${args.version}
          and status = any(${args.from as string[]}::text[])
        returning id, status, version, data
      ), logged as (
        insert into hrms_operation_events (tenant_id, record_id, actor_membership_id, action, reason, idempotency_key, fingerprint, response)
        select ${access.tenantId}, id, ${access.context.membershipId}, ${args.action}, ${args.reason}, ${args.key}, ${args.fingerprint},
               data || jsonb_build_object('id', id, 'status', status, 'version', version)
        from changed
      ), audited as (
        insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, before, after, request_id)
        select ${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, ${`travel_expense.${args.resource}.${args.action}`}, 'hrms_operation', id::text,
               ${args.reason}, ${JSON.stringify(args.before)}::jsonb, jsonb_build_object('status', status, 'version', version), ${uuidOrNull(args.requestId)}::uuid
        from changed
      ), outboxed as (
        insert into transactional_outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key)
        select ${access.tenantId}, ${args.eventType}, ${`hrms_operation.${args.resource}`}, id, ${JSON.stringify(args.outboxPayload)}::jsonb, ${`te-${args.key}`}
        from changed
        on conflict do nothing
      )
      select id from changed
    `,
  ];
  if (args.posting) {
    const posting = args.posting;
    statements.push(sqlClient`
      with target as (
        select 1 from hrms_operation_events where tenant_id = ${access.tenantId} and idempotency_key = ${args.key} and record_id = ${args.id}
      ), existing as (
        select id, attributes from payroll_inputs
        where tenant_id = ${access.tenantId} and employee_id = ${posting.employeeId} and pay_period_id = ${posting.payPeriodId} and pay_component_id = ${posting.payComponentId}
        order by created_at limit 1
      ), updated as (
        update payroll_inputs p
        set attributes = p.attributes || jsonb_build_object(
          'amount_minor', coalesce((p.attributes->>'amount_minor')::bigint, 0) + ${posting.amountMinor}::bigint,
          'component', ${posting.component}::text,
          'source_ids', coalesce(p.attributes->'source_ids', '[]'::jsonb) || jsonb_build_array(${posting.sourceId}::text))
        from existing x
        where p.tenant_id = ${access.tenantId} and p.id = x.id and exists (select 1 from target)
          and not coalesce(x.attributes->'source_ids', '[]'::jsonb) @> jsonb_build_array(${posting.sourceId}::text)
        returning p.id
      ), inserted as (
        insert into payroll_inputs (id, tenant_id, employee_id, pay_component_id, pay_period_id, attributes)
        select gen_random_uuid(), ${access.tenantId}, ${posting.employeeId}, ${posting.payComponentId}, ${posting.payPeriodId},
               jsonb_build_object('amount_minor', ${posting.amountMinor}::bigint, 'component', ${posting.component}::text, 'note', ${posting.note}::text,
                                  'source_ids', jsonb_build_array(${posting.sourceId}::text))
        where exists (select 1 from target) and not exists (select 1 from existing)
        returning id
      ), posted as (select id from updated union all select id from inserted)
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      select ${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'payroll.input_desk_post', 'payroll_input', id::text, ${posting.note},
             jsonb_build_object('component', ${posting.component}::text, 'amount_minor', ${posting.amountMinor}::bigint, 'source_id', ${posting.sourceId}::text), ${uuidOrNull(args.requestId)}::uuid
      from posted
    `);
  }
  const results = await tenantTx(access, statements);
  return (results[1] as Array<{ id: string }>).length === 1;
}

/** Store a receipt file's document row, version and audit entry (the bytes are already in the store). */
export async function insertReceipt(access: Access, args: {
  documentId: string; versionId: string; employeeId: string | null; title: string; mime: string; stored: Record<string, unknown>;
  sha256: string; sizeBytes: number; requestId: string; documentTypeCode: string; documentTypeName: string;
}): Promise<void> {
  await tenantTx(access, [
    sqlClient`
      insert into document_types (id, tenant_id, attributes)
      select gen_random_uuid(), ${access.tenantId}, jsonb_build_object('code', ${args.documentTypeCode}::text, 'name', ${args.documentTypeName}::text)
      where not exists (select 1 from document_types where tenant_id = ${access.tenantId} and attributes->>'code' = ${args.documentTypeCode})
    `,
    sqlClient`
      insert into documents (id, tenant_id, document_type_id, employee_id, candidate_id, attributes)
      values (${args.documentId}, ${access.tenantId},
        (select id from document_types where tenant_id = ${access.tenantId} and attributes->>'code' = ${args.documentTypeCode} order by created_at limit 1),
        ${args.employeeId}, null,
        ${JSON.stringify({ title: args.title, classification: "other", current_version: 1, purpose: "expense_receipt" })}::jsonb)
    `,
    sqlClient`
      insert into document_versions (id, tenant_id, document_id, attributes)
      values (${args.versionId}, ${access.tenantId}, ${args.documentId},
        ${JSON.stringify({ version: 1, title: args.title, mime: args.mime, scan: "pending_scan", ...args.stored })}::jsonb)
    `,
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'travel_expense.receipt_upload', 'document', ${args.documentId},
        'Expense receipt upload', ${JSON.stringify({ sha256: args.sha256, size_bytes: args.sizeBytes, mime: args.mime })}::jsonb, ${uuidOrNull(args.requestId)}::uuid)
    `,
  ]);
}
