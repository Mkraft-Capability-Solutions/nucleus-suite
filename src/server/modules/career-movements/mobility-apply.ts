import "server-only";

import { randomUUID } from "node:crypto";
import { sqlClient } from "@/lib/db/index";
import { recordCareerMovement } from "@/server/modules/career-movements/career-movements";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { MOBILITY_RESOURCE } from "@/server/talent/mobility";
import { parseOperationalInput } from "@/server/workflows/operational-validation";

/**
 * Group leadership applies a mobility move outright.
 *
 * A super admin's request needs nobody's approval, so it is not parked as a draft:
 * the request is recorded straight as `completed`, and the move itself is made -
 * a new career stint in the target company, and, once the effective date has come,
 * the employee's role, department, location and legal entity. Everyone else still
 * goes through draft -> submitted -> approved.
 */
export function isGroupSuperAdmin(access: Access): boolean {
  const roles = access.context.roles.map((role) => role.toLowerCase());
  return roles.some((role) => ["owner", "super_admin", "super-admin"].includes(role)) || access.context.permissions.includes("tenant.manage");
}

type CurrentPlacement = {
  company: string | null;
  industry: string | null;
  country: string | null;
  grade: string | null;
};

async function currentPlacement(access: Access, employeeId: string): Promise<CurrentPlacement> {
  const [stintRows, entityRows] = await tenantTx(access, [
    sqlClient`select group_company, industry, country, grade from employee_career_movements
      where tenant_id = ${access.tenantId} and employee_id = ${employeeId}
      order by effective_from desc limit 1`,
    sqlClient`select le.legal_name, le.attributes->>'industry' as industry from employments em
      join legal_entities le on le.tenant_id = em.tenant_id and le.id = em.legal_entity_id
      where em.tenant_id = ${access.tenantId} and em.employee_id = ${employeeId}
      order by em.created_at desc limit 1`,
  ]);
  const stint = (stintRows as Array<{ group_company: string; industry: string; country: string | null; grade: string | null }>)[0];
  const entity = (entityRows as Array<{ legal_name: string; industry: string | null }>)[0];
  return {
    company: stint?.group_company ?? entity?.legal_name ?? null,
    industry: stint?.industry ?? entity?.industry ?? null,
    country: stint?.country ?? null,
    grade: stint?.grade ?? null,
  };
}

/** The target company's legal entity and industry, when this workspace knows them. */
async function targetCompany(access: Access, name: string): Promise<{ entityId: string | null; industry: string | null }> {
  const [entityRows, stintRows] = await tenantTx(access, [
    sqlClient`select id, attributes->>'industry' as industry from legal_entities
      where tenant_id = ${access.tenantId} and lower(legal_name) = lower(${name}) limit 1`,
    sqlClient`select industry from employee_career_movements
      where tenant_id = ${access.tenantId} and lower(group_company) = lower(${name})
      order by effective_from desc limit 1`,
  ]);
  const entity = (entityRows as Array<{ id: string; industry: string | null }>)[0];
  const stint = (stintRows as Array<{ industry: string }>)[0];
  return { entityId: entity?.id ?? null, industry: entity?.industry ?? stint?.industry ?? null };
}

export async function applyMobilityDirectly(access: Access, input: unknown, requestId: string) {
  if (!isGroupSuperAdmin(access)) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "Only group leadership can apply a move without approval. Raise it as a request instead." });
  }
  const data = parseOperationalInput(MOBILITY_RESOURCE, input) as Record<string, unknown>;
  const employeeId = String(data.employeeId ?? "");
  const [employeeRows] = await tenantTx(access, [
    sqlClient`select id, designation, department, location from employees where tenant_id = ${access.tenantId} and id = ${employeeId} limit 1`,
  ]);
  const employee = (employeeRows as Array<{ id: string; designation: string | null; department: string | null; location: string | null }>)[0];
  if (!employee) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });

  const effectiveDate = String(data.effectiveDate);
  const targetRole = String(data.targetRole);
  const targetDepartment = String(data.targetDepartment);
  const targetLocation = String(data.targetLocation);
  const now = await currentPlacement(access, employeeId);
  const targetOrganization = typeof data.targetOrganization === "string" && data.targetOrganization.trim() ? data.targetOrganization.trim() : now.company;
  const target = targetOrganization ? await targetCompany(access, targetOrganization) : { entityId: null, industry: null };
  const crossCompany = Boolean(targetOrganization && now.company && targetOrganization.toLowerCase() !== now.company.toLowerCase());

  // 1. The career stint: validates the date against the employee's history before anything is written.
  let stintId: string | null = null;
  if (targetOrganization) {
    const stint = await recordCareerMovement(
      access,
      {
        employeeId,
        movementType: crossCompany ? "transfer" : "redeployment",
        groupCompany: targetOrganization,
        legalEntityId: target.entityId ?? undefined,
        industry: target.industry ?? now.industry ?? "General",
        plant: targetLocation,
        location: null,
        country: now.country,
        department: targetDepartment,
        jobTitle: targetRole,
        grade: now.grade,
        effectiveFrom: effectiveDate,
        reason: String(data.motivation ?? "").slice(0, 500) || null,
      },
      requestId,
    );
    stintId = stint.id;
  }

  // 2. The employee master, once the move is in force. A future-dated move stays a scheduled stint.
  const today = new Date().toISOString().slice(0, 10);
  const inForce = effectiveDate <= today;
  const recordId = randomUUID();
  const stored = {
    ...data,
    targetOrganization: targetOrganization ?? null,
    appliedDirectly: true,
    appliedAt: new Date().toISOString(),
    appliedInForce: inForce,
    careerStintId: stintId,
    previous: { designation: employee.designation, department: employee.department, location: employee.location, organization: now.company },
  };
  const response = { ...stored, id: recordId, status: "completed", version: 1, createdByMembershipId: access.context.membershipId };
  await tenantTx(access, [
    sqlClient`insert into hrms_operation_records (id, tenant_id, resource, data, status, version, employee_id, created_by_membership_id)
      values (${recordId}, ${access.tenantId}, ${MOBILITY_RESOURCE}, ${JSON.stringify(stored)}::jsonb, 'completed', 1, ${employeeId}, ${access.context.membershipId})`,
    sqlClient`insert into hrms_operation_events (tenant_id, record_id, actor_membership_id, action, reason, idempotency_key, fingerprint, response)
      values (${access.tenantId}, ${recordId}, ${access.context.membershipId}, 'apply', 'Applied directly by group leadership',
        ${`mobility-apply-${recordId}`}, ${recordId}, ${JSON.stringify(response)}::jsonb)`,
    ...(inForce
      ? [
          sqlClient`update employees set designation = ${targetRole}, department = ${targetDepartment}, location = ${targetLocation},
              version = version + 1, updated_at = now()
            where tenant_id = ${access.tenantId} and id = ${employeeId}`,
          ...(target.entityId && crossCompany
            ? [sqlClient`update employments set legal_entity_id = ${target.entityId}, updated_at = now()
                where tenant_id = ${access.tenantId} and id = (
                  select id from employments where tenant_id = ${access.tenantId} and employee_id = ${employeeId} order by created_at desc limit 1)`]
            : []),
        ]
      : []),
    sqlClient`insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId},
        'operations.mobility.apply', 'hrms_operation', ${recordId},
        ${`Mobility applied directly by group leadership${inForce ? "" : ` (effective ${effectiveDate})`}`},
        ${JSON.stringify({ employeeId, targetOrganization, targetRole, targetDepartment, targetLocation, effectiveDate, inForce })}::jsonb,
        ${uuidOrNull(requestId)}::uuid)`,
  ]);
  return { id: recordId, status: "completed", inForce, effectiveDate, careerStintId: stintId, targetOrganization };
}
