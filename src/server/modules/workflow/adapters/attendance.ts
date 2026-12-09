import "server-only";

import { sqlClient } from "@/lib/db";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import type { DecisionPlan, SubjectAdapter } from "../service";
import type { Statement } from "../repository";

/**
 * Attendance regularization on the engine (plan P2). Status vocabulary of the legacy module is kept
 * (submitted -> supervisor_approved -> approved | rejected), so the queue and register screens are
 * unchanged. Final approval emits `attendance.day_regularized` for payroll readiness.
 */

export const REGULARIZATION_CODE = "ATTENDANCE_REGULARIZATION";
export const REGULARIZATION_SUBJECT = "attendance_regularization";

const STAGE_FOR_STEP: Record<string, "supervisor" | "time_office"> = { supervisor: "supervisor", time_office: "time_office" };

export const regularizationAdapter: SubjectAdapter = {
  async onDecision(access: Access, plan: DecisionPlan): Promise<Statement[]> {
    const [rows] = await tenantTx(access, [
      sqlClient`
        select ar.id, ae.employee_id, coalesce(ar.attributes->>'date', ae.attributes->>'date') as date
        from attendance_regularizations ar join attendance_entries ae on ae.tenant_id = ar.tenant_id and ae.id = ar.attendance_entry_id
        where ar.tenant_id = ${access.tenantId} and ar.id = ${plan.instance.subject_id} limit 1
      `,
    ]);
    const found = (rows as Array<{ id: string; employee_id: string; date: string | null }>)[0];
    if (!found) return [];
    const stage = STAGE_FOR_STEP[plan.step.key] ?? plan.step.key;
    const status = plan.outcome.state === "rejected" ? "rejected" : plan.outcome.state === "approved" ? "approved" : "supervisor_approved";
    const patch = { status, [`${stage}_decision`]: plan.decision === "reject" ? "rejected" : "approved", [`${stage}_decided_by`]: access.context.actorUserId, decision_remarks: plan.comment };
    const statements: Statement[] = [
      sqlClient`update attendance_regularizations set attributes = attributes || ${JSON.stringify(patch)}::jsonb, updated_at = now() where tenant_id = ${access.tenantId} and id = ${found.id}`,
      sqlClient`
        insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
        values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, ${`attendance.regularize_${stage}_${plan.decision === "reject" ? "reject" : "approve"}`},
          'attendance_regularization', ${found.id}, ${plan.comment ?? "Regularization decided"}, ${JSON.stringify(patch)}::jsonb, ${uuidOrNull(plan.requestId)}::uuid)
      `,
    ];
    if (status === "approved") {
      statements.push(sqlClient`
        insert into transactional_outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key)
        values (${access.tenantId}, 'attendance.day_regularized', 'attendance_regularization', ${found.id},
          ${JSON.stringify({ regularizationId: found.id, employeeId: found.employee_id, date: found.date })}::jsonb, ${`att-regularized-${found.id}`})
        on conflict do nothing
      `);
    }
    return statements;
  },
};
