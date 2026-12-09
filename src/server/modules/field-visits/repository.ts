import "server-only";

import { sqlClient } from "@/lib/db";
import { FIELD_RESOURCE, VISIT_OUTCOMES, VISIT_STATUSES, type FieldVisit, type GeoPoint, type VisitOutcome, type VisitStatus } from "@/lib/field-visits/visits";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";

/**
 * Field visits are `hrms_operation_records` rows of resource `field_visits` (tenant RLS, tenant-led indexes, a
 * partial unique index allowing one open visit per employee — migration 0081). Each write is one statement that
 * reserves the Idempotency-Key in `hrms_operation_events`, changes the record (optimistic version check), appends the
 * history event and the audit event together, so a retry replays the stored response instead of writing twice.
 */

export type Scope = "all" | "team" | "self";
export type WriteResult = { response: Record<string, unknown>; conflict: boolean } | null;
export type EmployeeName = { id: string; name: string; employeeCode: string | null };

type VisitRow = { id: string; version: number; status: string; employee_id: string; created_by: string; data: Record<string, unknown> | null };

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim() : null);
const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null);

function point(lat: unknown, lng: unknown, accuracy: unknown): GeoPoint | null {
  const la = num(lat);
  const ln = num(lng);
  return la === null || ln === null ? null : { lat: la, lng: ln, accuracyM: num(accuracy) };
}

export function toVisit(row: VisitRow, membershipId: string): FieldVisit {
  const data = row.data ?? {};
  const status = (VISIT_STATUSES as readonly string[]).includes(row.status) ? (row.status as VisitStatus) : "checked_in";
  const outcome = (VISIT_OUTCOMES as readonly unknown[]).includes(data.outcome) ? (data.outcome as VisitOutcome) : null;
  return {
    id: row.id,
    version: Number(row.version),
    status,
    employeeId: row.employee_id,
    visitDate: text(data.visitDate) ?? "",
    clientName: text(data.clientName) ?? "",
    siteName: text(data.siteName) ?? "",
    siteAddress: text(data.siteAddress),
    purpose: text(data.purpose) ?? "",
    notes: text(data.notes),
    checkInAt: text(data.checkInAt) ?? "",
    checkIn: point(data.checkInLat, data.checkInLng, data.checkInAccuracyM),
    checkOutAt: text(data.checkOutAt),
    checkOut: point(data.checkOutLat, data.checkOutLng, data.checkOutAccuracyM),
    outcome,
    durationMinutes: num(data.durationMinutes),
    reviewReason: text(data.reviewReason) ?? text(data.cancelReason),
    reviewedAt: text(data.reviewedAt),
    createdByViewer: row.created_by === membershipId,
  };
}

export async function readTenantTimeZone(access: Access): Promise<string> {
  const [rows] = await tenantTx(access, [sqlClient`select nullif(timezone, '') as timezone from tenants where id = ${access.tenantId} limit 1`]);
  const zone = (rows as Array<{ timezone: string | null }>)[0]?.timezone ?? null;
  if (!zone) throw new HttpError({ status: 422, code: "TIMEZONE_REQUIRED", message: "Set the organisation's time zone before field visits can be logged." });
  return zone;
}

/** Visits on one day: the caller's own (`mine`) or everyone else in the caller's scope (`team`). */
export async function readDayVisits(access: Access, args: { scope: Scope; date: string; view: "mine" | "team" }): Promise<FieldVisit[]> {
  const me = access.context.employeeId ?? null;
  const [rows] = await tenantTx(access, [sqlClient`
    select r.id::text as id, r.version, r.status, r.employee_id::text as employee_id, r.created_by_membership_id::text as created_by, r.data
    from hrms_operation_records r
    where r.tenant_id = ${access.tenantId} and r.resource = ${FIELD_RESOURCE} and r.employee_id is not null
      and r.data->>'visitDate' = ${args.date}
      and ((${args.view} = 'mine' and r.employee_id = ${me}::uuid)
        or (${args.view} = 'team' and r.employee_id is distinct from ${me}::uuid
          and (${args.scope} = 'all' or (${args.scope} = 'team' and r.employee_id in (select e.id from employees e
            where e.tenant_id = ${access.tenantId} and e.manager_employee_id = ${me}::uuid)))))
    order by r.employee_id, r.data->>'checkInAt', r.id
    limit 1000`]);
  return (rows as VisitRow[]).map((row) => toVisit(row, access.context.membershipId));
}

/** One visit the caller may see, or null. */
export async function readVisit(access: Access, id: string, scope: Scope): Promise<FieldVisit | null> {
  const me = access.context.employeeId ?? null;
  const [rows] = await tenantTx(access, [sqlClient`
    select r.id::text as id, r.version, r.status, r.employee_id::text as employee_id, r.created_by_membership_id::text as created_by, r.data
    from hrms_operation_records r
    where r.tenant_id = ${access.tenantId} and r.resource = ${FIELD_RESOURCE} and r.id = ${id}::uuid
      and (${scope} = 'all' or r.employee_id = ${me}::uuid or (${scope} = 'team' and r.employee_id in (select e.id from employees e
        where e.tenant_id = ${access.tenantId} and e.manager_employee_id = ${me}::uuid)))
    limit 1`]);
  const row = (rows as VisitRow[])[0];
  return row ? toVisit(row, access.context.membershipId) : null;
}

function uniqueViolation(error: unknown): never {
  const code = error && typeof error === "object" && "code" in error ? (error as { code?: string }).code : undefined;
  if (code === "23505") throw new HttpError({ status: 409, code: "OPEN_VISIT_EXISTS", message: "A visit is already open or this request is still being processed. Refresh and try again." });
  throw error;
}

function first(results: unknown[]): WriteResult {
  return (results[0] as Array<{ response: Record<string, unknown>; conflict: boolean }>)[0] ?? null;
}

export async function insertVisit(access: Access, args: { id: string; employeeId: string; data: Record<string, unknown>; key: string; fingerprint: string; reason: string; requestId: string }): Promise<WriteResult> {
  const results = await tenantTx(access, [sqlClient.query(`
    with prior as (select fingerprint, response, actor_membership_id from hrms_operation_events where tenant_id = $1::uuid and idempotency_key = $2),
    candidate as (
      select $3::uuid as id, $4::uuid as employee_id, $5::jsonb as data
      where not exists (select 1 from prior)
        and exists (select 1 from employees e where e.tenant_id = $1::uuid and e.id = $4::uuid)
        and not exists (select 1 from hrms_operation_records r where r.tenant_id = $1::uuid and r.resource = '${FIELD_RESOURCE}' and r.employee_id = $4::uuid and r.status = 'checked_in')),
    changed as (insert into hrms_operation_records (id, tenant_id, resource, employee_id, status, version, data, created_by_membership_id)
      select id, $1::uuid, '${FIELD_RESOURCE}', employee_id, 'checked_in', 1, data, $6::uuid from candidate
      returning id, status, version, employee_id, data),
    logged as (insert into hrms_operation_events (tenant_id, record_id, actor_membership_id, action, reason, idempotency_key, fingerprint, response)
      select $1::uuid, id, $6::uuid, 'check_in', $8, $2, $7, data || jsonb_build_object('id', id, 'status', status, 'version', version, 'employeeId', employee_id)
      from changed returning response),
    audited as (insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      select $1::uuid, $9, $6::uuid, 'field_visits.check_in', 'field_visit', id, $8, jsonb_build_object('status', status, 'version', version), $10::uuid from changed)
    select response, false as conflict from logged
    union all select response, (fingerprint <> $7 or actor_membership_id <> $6::uuid) as conflict from prior`,
  [access.tenantId, args.key, args.id, args.employeeId, JSON.stringify(args.data), access.context.membershipId, args.fingerprint, args.reason, access.context.actorUserId, uuidOrNull(args.requestId)])]).catch(uniqueViolation);
  return first(results);
}

export async function updateVisit(access: Access, args: {
  id: string; version: number; from: readonly string[]; to: string; patch: Record<string, unknown>; action: string; reason: string;
  scope: Scope; review: boolean; key: string; fingerprint: string; requestId: string;
}): Promise<WriteResult> {
  const results = await tenantTx(access, [sqlClient.query(`
    with prior as (select fingerprint, response, actor_membership_id from hrms_operation_events where tenant_id = $1::uuid and idempotency_key = $2),
    candidate as (
      select r.id, r.version + 1 as version, $5::text as status, r.data || $6::jsonb as data, r.employee_id
      from hrms_operation_records r
      where r.tenant_id = $1::uuid and r.resource = '${FIELD_RESOURCE}' and r.id = $3::uuid and r.version = $4::int
        and r.status in (select jsonb_array_elements_text($7::jsonb))
        and not exists (select 1 from prior)
        and ($8 = 'all' or r.employee_id = $9::uuid or ($8 = 'team' and r.employee_id in (select e.id from employees e where e.tenant_id = $1::uuid and e.manager_employee_id = $9::uuid)))
        and (not $10::boolean or (r.employee_id is distinct from $9::uuid and r.created_by_membership_id <> $11::uuid))),
    changed as (update hrms_operation_records r set status = c.status, version = c.version, data = c.data, updated_at = now()
      from candidate c where r.tenant_id = $1::uuid and r.id = c.id
      returning r.id, r.status, r.version, r.employee_id, r.data),
    logged as (insert into hrms_operation_events (tenant_id, record_id, actor_membership_id, action, reason, idempotency_key, fingerprint, response)
      select $1::uuid, id, $11::uuid, $12, $13, $2, $14, data || jsonb_build_object('id', id, 'status', status, 'version', version, 'employeeId', employee_id)
      from changed returning response),
    audited as (insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      select $1::uuid, $15, $11::uuid, 'field_visits.' || $12, 'field_visit', id, $13, jsonb_build_object('status', status, 'version', version), $16::uuid from changed)
    select response, false as conflict from logged
    union all select response, (fingerprint <> $14 or actor_membership_id <> $11::uuid) as conflict from prior`,
  [access.tenantId, args.key, args.id, args.version, args.to, JSON.stringify(args.patch), JSON.stringify(args.from), args.scope, access.context.employeeId ?? null,
    args.review, access.context.membershipId, args.action, args.reason, args.fingerprint, access.context.actorUserId, uuidOrNull(args.requestId)])]);
  return first(results);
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
