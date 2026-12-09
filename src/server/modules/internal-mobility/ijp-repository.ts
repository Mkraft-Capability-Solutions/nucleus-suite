import "server-only";

import { sqlClient } from "@/lib/db/index";
import { departmentNameSql, locationNameSql } from "@/server/organization/org-labels";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { IJP_APPLICATION_KIND } from "./ijp-rules";

/**
 * Internal job postings — data access. Every statement runs through `tenantTx` (tenant prelude first, RLS as the
 * backstop) and still filters on `tenant_id` explicitly. Reads are bounded.
 */

export const IJP_READ_LIMIT = 200;

export type PostingRow = {
  id: string;
  attributes: Record<string, unknown>;
  hiring_manager_employee_id: string | null;
  department_name: string | null;
  hiring_manager_name: string | null;
  hiring_manager_location: string | null;
  applicant_count: number | string;
};

export type ApplicantRow = {
  id: string;
  employee_code: string | null;
  first_name: string | null;
  last_name: string | null;
  designation: string | null;
  department: string | null;
  location: string | null;
  status: string;
  joining_date: string | null;
  manager_employee_id: string | null;
  last_rating: number | string | null;
};

export type ApplicationRow = {
  id: string;
  employee_id: string;
  reference_id: string;
  status: string;
  data: Record<string, unknown>;
  created_at: string | Date;
  updated_at: string | Date;
  requisition_attributes: Record<string, unknown> | null;
  department_name: string | null;
  employee_code: string | null;
  first_name: string | null;
  last_name: string | null;
  designation: string | null;
  current_department: string | null;
  manager_name: string | null;
  mobility_status: string | null;
};

export type ApplicationScope = "all" | "team" | "self" | "none";

/** Open and closed internal postings, with the live applicant count. */
export async function selectPostings(access: Access): Promise<PostingRow[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select r.id, r.attributes, r.hiring_manager_employee_id,
        coalesce(d.attributes->>'name', '') as department_name,
        nullif(trim(coalesce(hm.first_name, '') || ' ' || coalesce(hm.last_name, '')), '') as hiring_manager_name,
        ${sqlClient.unsafe(locationNameSql("hm"))} as hiring_manager_location,
        (select count(*) from vp_feature_records a
          where a.tenant_id = r.tenant_id and a.kind = ${IJP_APPLICATION_KIND} and a.reference_id = r.id
            and a.status not in ('withdrawn')) as applicant_count
      from requisitions r
      left join departments d on d.tenant_id = r.tenant_id and d.id = r.department_id
      left join employees hm on hm.tenant_id = r.tenant_id and hm.id = r.hiring_manager_employee_id
      where r.tenant_id = ${access.tenantId} and r.attributes ? 'internal_posting'
      order by (r.attributes->'internal_posting'->>'status') = 'open' desc, r.attributes->'internal_posting'->>'closesOn' asc, r.id
      limit ${IJP_READ_LIMIT}
    `,
  ]);
  return rows as PostingRow[];
}

export type PostableRow = { id: string; attributes: Record<string, unknown>; department_name: string | null; hiring_manager_location: string | null };

/** Approved requisitions that are not currently open to internal applicants. */
export async function selectPostable(access: Access): Promise<PostableRow[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select r.id, r.attributes, coalesce(d.attributes->>'name', '') as department_name,
        ${sqlClient.unsafe(locationNameSql("hm"))} as hiring_manager_location
      from requisitions r
      left join departments d on d.tenant_id = r.tenant_id and d.id = r.department_id
      left join employees hm on hm.tenant_id = r.tenant_id and hm.id = r.hiring_manager_employee_id
      where r.tenant_id = ${access.tenantId} and coalesce(r.attributes->>'status', 'draft') = 'approved'
        and coalesce(r.attributes->'internal_posting'->>'status', 'none') <> 'open'
      order by r.created_at desc
      limit ${IJP_READ_LIMIT}
    `,
  ]);
  return rows as PostableRow[];
}

export async function selectRequisitionForPosting(access: Access, requisitionId: string): Promise<{ id: string; attributes: Record<string, unknown>; hiring_manager_employee_id: string | null } | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`select id, attributes, hiring_manager_employee_id from requisitions where tenant_id = ${access.tenantId} and id = ${requisitionId} limit 1`,
  ]);
  return (rows as Array<{ id: string; attributes: Record<string, unknown>; hiring_manager_employee_id: string | null }>)[0] ?? null;
}

/** The employee's facts that eligibility reads: status, joining date, manager and last completed rating. */
export async function selectApplicant(access: Access, employeeId: string): Promise<ApplicantRow | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select e.id, e.employee_code, e.first_name, e.last_name, e.designation,
        ${sqlClient.unsafe(departmentNameSql("e"))} as department, ${sqlClient.unsafe(locationNameSql("e"))} as location,
        e.status, e.joining_date::text as joining_date, e.manager_employee_id,
        (select (rp.attributes->>'final_rating')::numeric from review_participants rp
          where rp.tenant_id = e.tenant_id and rp.employee_id = e.id and rp.attributes->>'final_rating' ~ '^[0-9]+(\\.[0-9]+)?$'
          order by rp.created_at desc limit 1) as last_rating
      from employees e
      where e.tenant_id = ${access.tenantId} and e.id = ${employeeId}
      limit 1
    `,
  ]);
  return (rows as ApplicantRow[])[0] ?? null;
}

/**
 * Applications in the caller's scope. `team` is the manager recorded on the application when it was submitted, so a
 * later reporting-line change cannot hand an acknowledgement to someone who was never notified.
 */
export async function selectApplications(access: Access, scope: ApplicationScope, viewerEmployeeId: string | null, applicationId: string | null = null): Promise<ApplicationRow[]> {
  if (scope === "none") return [];
  const [rows] = await tenantTx(access, [
    sqlClient`
      select a.id, a.employee_id, a.reference_id, a.status, a.data, a.created_at, a.updated_at,
        r.attributes as requisition_attributes, coalesce(d.attributes->>'name', '') as department_name,
        e.employee_code, e.first_name, e.last_name, e.designation, ${sqlClient.unsafe(departmentNameSql("e"))} as current_department,
        nullif(trim(coalesce(m.first_name, '') || ' ' || coalesce(m.last_name, '')), '') as manager_name,
        mob.status as mobility_status
      from vp_feature_records a
      join employees e on e.tenant_id = a.tenant_id and e.id = a.employee_id
      left join requisitions r on r.tenant_id = a.tenant_id and r.id = a.reference_id
      left join departments d on d.tenant_id = r.tenant_id and d.id = r.department_id
      left join employees m on m.tenant_id = a.tenant_id and m.id::text = a.data->>'managerEmployeeId'
      left join hrms_operation_records mob on mob.tenant_id = a.tenant_id and mob.resource = 'mobility' and mob.id::text = a.data->>'mobilityRequestId'
      where a.tenant_id = ${access.tenantId} and a.kind = ${IJP_APPLICATION_KIND}
        and (${applicationId}::uuid is null or a.id = ${applicationId}::uuid)
        and (${scope} = 'all'
          or (${scope} = 'self' and a.employee_id = ${viewerEmployeeId}::uuid)
          or (${scope} = 'team' and (a.data->>'managerEmployeeId' = ${viewerEmployeeId}::text or a.employee_id = ${viewerEmployeeId}::uuid)))
      order by a.created_at desc, a.id desc
      limit ${IJP_READ_LIMIT}
    `,
  ]);
  return rows as ApplicationRow[];
}

type Outbox = { eventType: string; aggregateId: string; payload: Record<string, unknown> };
type Audit = { action: string; entityType: string; entityId: string; reason: string; after: Record<string, unknown>; requestId: string };

/**
 * `with changed as (<write> returning id)` followed by the audit row and the outbox event selected FROM `changed`, so
 * both exist exactly when the write matched, in the same statement and transaction.
 */
function auditedWrite(access: Access, write: unknown, audit: Audit, outbox: Outbox) {
  return sqlClient`
    with changed as (${write}),
    audited as (
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      select ${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, ${audit.action}, ${audit.entityType}, ${audit.entityId},
        ${audit.reason}, ${JSON.stringify(audit.after)}::jsonb, ${uuidOrNull(audit.requestId)}::uuid
      from changed
    ),
    published as (
      insert into transactional_outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload)
      select ${access.tenantId}, ${outbox.eventType}, 'internal_job', ${outbox.aggregateId}, ${JSON.stringify(outbox.payload)}::jsonb
      from changed
    )
    select id from changed
  `;
}

async function matched(access: Access, statement: unknown): Promise<boolean> {
  const [rows] = await tenantTx(access, [statement]);
  return (rows as unknown[]).length > 0;
}

export async function selectRequisitionVersion(access: Access, requisitionId: string): Promise<number | null> {
  const [rows] = await tenantTx(access, [sqlClient`select version from requisitions where tenant_id = ${access.tenantId} and id = ${requisitionId} limit 1`]);
  const row = (rows as Array<{ version: number | string }>)[0];
  return row ? Number(row.version) : null;
}

/** Opens, updates or closes a posting, guarded on the requisition version (optimistic concurrency). */
export async function writePosting(
  access: Access,
  args: { requisitionId: string; expectedVersion: number; posting: Record<string, unknown>; audit: Audit; outbox: Outbox },
): Promise<boolean> {
  const write = sqlClient`
    update requisitions set attributes = jsonb_set(attributes, '{internal_posting}', ${JSON.stringify(args.posting)}::jsonb, true),
      version = version + 1, updated_at = now()
    where tenant_id = ${access.tenantId} and id = ${args.requisitionId} and version = ${args.expectedVersion}
    returning id
  `;
  return matched(access, auditedWrite(access, write, args.audit, args.outbox));
}

/** One application per employee per requisition: the unique external key makes a duplicate a no-op. */
export async function insertApplication(
  access: Access,
  args: { id: string; employeeId: string; requisitionId: string; externalKey: string; appliedOn: string; data: Record<string, unknown>; audit: Audit; outbox: Outbox },
): Promise<boolean> {
  const write = sqlClient`
    insert into vp_feature_records (id, tenant_id, kind, employee_id, reference_id, external_key, status, effective_on, data, created_by_membership_id)
    values (${args.id}, ${access.tenantId}, ${IJP_APPLICATION_KIND}, ${args.employeeId}, ${args.requisitionId}, ${args.externalKey}, 'applied',
      ${args.appliedOn}::date, ${JSON.stringify(args.data)}::jsonb, ${access.context.membershipId})
    on conflict (tenant_id, kind, external_key) where external_key is not null do nothing
    returning id
  `;
  return matched(access, auditedWrite(access, write, args.audit, args.outbox));
}

/** Guarded on the application's own version so two recruiters can never both move the same applicant. */
export async function updateApplication(
  access: Access,
  args: { id: string; expectedVersion: number; status: string; data: Record<string, unknown>; audit: Audit; outbox: Outbox },
): Promise<boolean> {
  const write = sqlClient`
    update vp_feature_records set status = ${args.status}, data = ${JSON.stringify({ ...args.data, version: args.expectedVersion + 1 })}::jsonb, updated_at = now()
    where tenant_id = ${access.tenantId} and id = ${args.id} and kind = ${IJP_APPLICATION_KIND}
      and coalesce((data->>'version')::int, 1) = ${args.expectedVersion}
    returning id
  `;
  return matched(access, auditedWrite(access, write, args.audit, args.outbox));
}
