import "server-only";

import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import type { DecisionPlan, SubjectAdapter } from "../service";
import type { Statement } from "../repository";

/**
 * Joiner onboarding on the engine (plan P3). `employee.joined` starts the JOINER_ONBOARDING instance and the
 * lifecycle onboarding record (existing `startOnboarding`); every engine step is mirrored as a required
 * onboarding task so the onboarding screens show them. Step completion marks the mirror task done in the same
 * transaction; the cross-module side effects (asset allocation, payroll setup, access) run from the
 * `workflow.task.decided` outbox event through the existing services. The completion gate activates the employee
 * only when the workflow is complete AND every required onboarding task is done.
 */

export const JOINER_CODE = "JOINER_ONBOARDING";
export const JOINER_SUBJECT = "employee";

export const joinerAdapter: SubjectAdapter = {
  async onDecision(access: Access, plan: DecisionPlan): Promise<Statement[]> {
    return [
      sqlClient`
        update onboarding_tasks t set attributes = t.attributes || ${JSON.stringify({ status: "done", completed_by: access.context.actorUserId, note: plan.comment })}::jsonb, updated_at = now()
        from onboarding_instances i
        where t.tenant_id = ${access.tenantId} and i.tenant_id = t.tenant_id and i.id = t.onboarding_instance_id
          and i.workflow_instance_id = ${plan.instance.id}::uuid and t.attributes->>'key' = ${plan.step.key} and t.attributes->>'status' <> 'done'
      `,
    ];
  },
};

/** Creates (or reuses) the onboarding record for a joiner, links it to the engine instance and mirrors its steps. */
export async function linkOnboardingRecord(access: Access, args: { employeeId: string; workflowInstanceId: string; requestId: string | null }): Promise<string> {
  const { startOnboarding } = await import("@/server/lifecycle/service");
  try {
    await startOnboarding(access, { employeeId: args.employeeId, templateCode: "DAY1-STD" }, args.requestId ?? "");
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 409)) throw error;
  }
  const [instanceRows, stepRows] = await tenantTx(access, [
    sqlClient`select id from onboarding_instances where tenant_id = ${access.tenantId} and employee_id = ${args.employeeId} order by created_at desc limit 1`,
    sqlClient`
      select s.step_key, s.name from workflow_instances i join workflow_steps s on s.tenant_id = i.tenant_id and s.workflow_version_id = i.workflow_version_id
      where i.tenant_id = ${access.tenantId} and i.id = ${args.workflowInstanceId} and s.kind in ('task', 'approval') order by s.position
    `,
  ]);
  const onboardingId = (instanceRows as Array<{ id: string }>)[0]?.id;
  if (!onboardingId) throw new HttpError({ status: 500, code: "INTERNAL", message: "Onboarding record was not created.", retryable: true });
  await tenantTx(access, [
    sqlClient`update onboarding_instances set workflow_instance_id = ${args.workflowInstanceId}, updated_at = now() where tenant_id = ${access.tenantId} and id = ${onboardingId}`,
    ...(stepRows as Array<{ step_key: string; name: string }>).map((step) => sqlClient`
      insert into onboarding_tasks (tenant_id, onboarding_instance_id, attributes)
      select ${access.tenantId}, ${onboardingId}, ${JSON.stringify({ key: step.step_key, title: step.name, required: true, owner: "workflow", status: "pending", workflow_step: true })}::jsonb
      where not exists (select 1 from onboarding_tasks t where t.tenant_id = ${access.tenantId} and t.onboarding_instance_id = ${onboardingId} and t.attributes->>'key' = ${step.step_key})
    `),
  ]);
  return onboardingId;
}

const stepDataSchema = z.object({ assetId: z.guid().optional(), issuedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), conditionAtIssue: z.string().max(40).optional() }).passthrough();

/** Side effect of one completed joiner step, through the owning module's service. */
export async function applyJoinerStep(access: Access, args: { stepKey: string; employeeId: string; data: unknown; requestId: string | null }): Promise<string> {
  const data = stepDataSchema.parse(args.data ?? {});
  switch (args.stepKey) {
    case "asset_allocation": {
      if (!data.assetId) return "no_asset_selected";
      const { allocateAsset, allocateAssetSchema } = await import("@/server/assets/service");
      // Parsed through the asset module's own schema: condition comes from the step data, else the schema default (new stock).
      const input = allocateAssetSchema.parse({ employeeId: args.employeeId, issuedOn: data.issuedOn ?? new Date().toISOString().slice(0, 10), conditionAtIssue: data.conditionAtIssue, reason: "Joiner onboarding allocation" });
      await allocateAsset(access, data.assetId, input, args.requestId ?? "");
      return "asset_allocated";
    }
    case "payroll_setup": {
      const { ensureEmployment } = await import("@/server/lifecycle/service");
      await ensureEmployment(access, args.employeeId);
      await tenantTx(access, [
        sqlClient`update employees set metadata = coalesce(metadata, '{}'::jsonb) || '{"payroll_setup":"done"}'::jsonb, updated_at = now() where tenant_id = ${access.tenantId} and id = ${args.employeeId}`,
      ]);
      return "payroll_ready";
    }
    case "access_provisioning": {
      const [rows] = await tenantTx(access, [
        sqlClient`update memberships set status = 'active', updated_at = now() where tenant_id = ${access.tenantId} and employee_id = ${args.employeeId} and status <> 'active' returning id`,
        sqlClient`
          insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, request_id)
          values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'onboarding.access_provisioned', 'employee', ${args.employeeId}, 'Joiner access provisioned', ${uuidOrNull(args.requestId)}::uuid)
        `,
      ]);
      return (rows as unknown[]).length > 0 ? "access_activated" : "access_already_active";
    }
    default:
      return "no_side_effect";
  }
}

export type JoinerGate = { employeeId: string; workflowComplete: boolean; pendingRequired: string[]; activated: boolean };

/** Completion gate: activate the employee once the engine instance is complete and no required task is pending. */
export async function evaluateJoinerGate(access: Access, employeeId: string, requestId: string | null = null): Promise<JoinerGate> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select o.id as onboarding_id, wi.state,
        coalesce((select array_agg(t.attributes->>'key') from onboarding_tasks t where t.tenant_id = o.tenant_id and t.onboarding_instance_id = o.id
          and coalesce((t.attributes->>'required')::boolean, false) and t.attributes->>'status' <> 'done'), '{}') as pending
      from onboarding_instances o
      left join workflow_instances wi on wi.tenant_id = o.tenant_id and wi.id = o.workflow_instance_id
      where o.tenant_id = ${access.tenantId} and o.employee_id = ${employeeId} and o.workflow_instance_id is not null
      order by o.created_at desc limit 1
    `,
  ]);
  const row = (rows as Array<{ onboarding_id: string; state: string | null; pending: string[] }>)[0];
  if (!row) return { employeeId, workflowComplete: false, pendingRequired: [], activated: false };
  const workflowComplete = row.state === "completed" || row.state === "approved";
  if (!workflowComplete || row.pending.length > 0) return { employeeId, workflowComplete, pendingRequired: row.pending, activated: false };
  await tenantTx(access, [
    sqlClient`update employees set status = 'active', updated_at = now() where tenant_id = ${access.tenantId} and id = ${employeeId}`,
    sqlClient`update onboarding_instances set attributes = attributes || '{"status":"completed"}'::jsonb, updated_at = now() where tenant_id = ${access.tenantId} and id = ${row.onboarding_id}`,
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'onboarding.completed', 'employee', ${employeeId}, 'Onboarding gate passed; employee active', ${uuidOrNull(requestId)}::uuid)
    `,
    sqlClient`
      insert into transactional_outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key)
      values (${access.tenantId}, 'onboarding.completed', 'employee', ${employeeId}, ${JSON.stringify({ employeeId, onboardingId: row.onboarding_id })}::jsonb, ${`onboarding-completed-${row.onboarding_id}`})
      on conflict do nothing
    `,
  ]);
  return { employeeId, workflowComplete, pendingRequired: [], activated: true };
}
