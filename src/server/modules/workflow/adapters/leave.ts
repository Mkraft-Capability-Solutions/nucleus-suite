import "server-only";

import { sqlClient } from "@/lib/db";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import type { DecisionPlan, SubjectAdapter } from "../service";
import type { Statement } from "../repository";

/**
 * Leave on the engine (plan P1). The engine decides; this adapter applies the outcome to the leave
 * subject in the SAME transaction and dual-writes the legacy `leave_approvals` chain so every legacy
 * reader keeps working until the contract phase (P12).
 */

export const LEAVE_CODE = "LEAVE_REQUEST";
export const LEAVE_SUBJECT = "leave_request";

/** Engine step -> legacy level/status (legacy readers know only these three levels). */
export const LEGACY_LEVEL: Record<string, { level: string; status: string }> = {
  manager: { level: "supervisor", status: "pending_supervisor" },
  hrbp: { level: "hod", status: "pending_hod" },
  department_head: { level: "hr_head", status: "pending_hr" },
};

export function legacyLevelFor(stepKey: string): { level: string; status: string } {
  return LEGACY_LEVEL[stepKey] ?? { level: stepKey, status: `pending_${stepKey}` };
}

type LeaveRow = { id: string; employee_id: string; leave_type: string; requested_days: number; status: string; leave_type_id: string | null; starts_on: string; ends_on: string };

export async function loadLeave(access: Access, id: string): Promise<LeaveRow | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id, employee_id, leave_type, requested_days::float as requested_days, status, leave_type_id, starts_on::text as starts_on, ends_on::text as ends_on
      from leave_requests where tenant_id = ${access.tenantId} and id = ${id} limit 1
    `,
  ]);
  return (rows as LeaveRow[])[0] ?? null;
}

export function leaveEventPayload(request: LeaveRow, status: string) {
  return { leaveRequestId: request.id, employeeId: request.employee_id, leaveType: request.leave_type, days: request.requested_days, startsOn: request.starts_on, endsOn: request.ends_on, status };
}

export const leaveAdapter: SubjectAdapter = {
  async onDecision(access: Access, plan: DecisionPlan): Promise<Statement[]> {
    const request = await loadLeave(access, plan.instance.subject_id);
    if (!request) return [];
    const statements: Statement[] = [];
    const actor = access.context.actorUserId;
    const comment = plan.comment;
    const current = legacyLevelFor(plan.step.key);
    const decided = plan.decision === "reject" ? "rejected" : "approved";
    // Legacy dual-write: settle the pending legacy row for this level (or record it if the chains diverged).
    statements.push(sqlClient`
      with settled as (
        update leave_approvals set status = ${decided}, approver_user_id = ${actor}, decided_at = now(), comment = ${comment}, updated_at = now()
        where tenant_id = ${access.tenantId} and leave_request_id = ${request.id} and status = 'pending'
        returning id
      )
      insert into leave_approvals (tenant_id, leave_request_id, level, approver_user_id, status, decided_at, comment)
      select ${access.tenantId}, ${request.id}, ${current.level}, ${actor}, ${decided}, now(), ${comment}
      where not exists (select 1 from settled)
    `);
    if (plan.outcome.state === "in_progress" && plan.outcome.nextStep) {
      const next = legacyLevelFor(plan.outcome.nextStep.key);
      statements.push(sqlClient`insert into leave_approvals (tenant_id, leave_request_id, level, status) values (${access.tenantId}, ${request.id}, ${next.level}, 'pending')`);
      statements.push(sqlClient`update leave_requests set status = ${next.status}, updated_at = now() where tenant_id = ${access.tenantId} and id = ${request.id}`);
      statements.push(sqlClient`
        insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, request_id)
        values (${access.tenantId}, ${actor}, ${access.context.membershipId}, ${`leave.approve_${current.level}`}, 'leave_request', ${request.id}, ${comment ?? "Approved"}, ${uuidOrNull(plan.requestId)}::uuid)
      `);
      return statements;
    }
    if (plan.outcome.state === "rejected") {
      statements.push(sqlClient`update leave_requests set status = 'rejected', updated_at = now() where tenant_id = ${access.tenantId} and id = ${request.id}`);
      statements.push(sqlClient`
        insert into leave_ledger_entries (tenant_id, employee_id, leave_request_id, leave_type_id, reverses_entry_id, attributes)
        select ${access.tenantId}, ${request.employee_id}, ${request.id}, ${request.leave_type_id}, r.id,
          ${JSON.stringify({ kind: "release", days: request.requested_days, leave_type: request.leave_type, note: "Released on rejection" })}::jsonb
        from leave_ledger_entries r
        where r.tenant_id = ${access.tenantId} and r.leave_request_id = ${request.id} and r.attributes->>'kind' = 'reserve'
          and not exists (select 1 from leave_ledger_entries x where x.tenant_id = r.tenant_id and x.leave_request_id = r.leave_request_id and x.attributes->>'kind' = 'release')
        limit 1
      `);
      statements.push(sqlClient`
        insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, request_id)
        values (${access.tenantId}, ${actor}, ${access.context.membershipId}, 'leave.reject', 'leave_request', ${request.id}, ${comment ?? "Rejected"}, ${uuidOrNull(plan.requestId)}::uuid)
      `);
      statements.push(sqlClient`
        insert into transactional_outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key)
        values (${access.tenantId}, 'leave.rejected', 'leave_request', ${request.id}, ${JSON.stringify(leaveEventPayload(request, "rejected"))}::jsonb, ${`leave-rejected-${request.id}`})
        on conflict do nothing
      `);
      return statements;
    }
    if (plan.outcome.state === "approved") {
      statements.push(sqlClient`update leave_requests set status = 'approved', updated_at = now() where tenant_id = ${access.tenantId} and id = ${request.id}`);
      statements.push(sqlClient`
        insert into leave_ledger_entries (tenant_id, employee_id, leave_request_id, leave_type_id, attributes)
        values (${access.tenantId}, ${request.employee_id}, ${request.id}, ${request.leave_type_id},
          ${JSON.stringify({ kind: "debit", days: request.requested_days, leave_type: request.leave_type, note: "Debited on final approval" })}::jsonb)
      `);
      statements.push(sqlClient`
        insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, request_id)
        values (${access.tenantId}, ${actor}, ${access.context.membershipId}, 'leave.approve_final', 'leave_request', ${request.id}, ${comment ?? "Final approval"}, ${uuidOrNull(plan.requestId)}::uuid)
      `);
      statements.push(sqlClient`
        insert into transactional_outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key)
        values (${access.tenantId}, 'leave.approved', 'leave_request', ${request.id}, ${JSON.stringify(leaveEventPayload(request, "approved"))}::jsonb, ${`leave-approved-${request.id}`})
        on conflict do nothing
      `);
    }
    return statements;
  },
};
