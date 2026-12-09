import "server-only";

import { sqlClient } from "@/lib/db";
import { enforce, tenantTx, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { LEAVE_CODE, LEAVE_SUBJECT } from "./adapters/leave";
import * as repo from "./repository";

/**
 * Expand/migrate/contract for leave (ADR-0016): legacy `leave_approvals` rows are mirrored into
 * engine instances/tasks with `legacy_ref = 'leave_approvals:<id>'`. The same set-based SQL serves
 *   - the historical backfill (mode `backfill`, all requests without an instance), and
 *   - shadow mode (mode `shadow`, legacy decides, engine mirrors after every legacy decision).
 * It is idempotent (unique legacy_ref + unique subject index); re-running changes nothing.
 * `reconcileLeave` is the cut-over gate: it must report zero differences.
 */

const LEVEL_TO_STEP = `case la.level when 'supervisor' then 'manager' when 'hod' then 'hrbp' when 'hr_head' then 'department_head' else la.level end`;
const REQUEST_TO_STATE = `case lr.status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'cancelled' then 'cancelled' else 'in_progress' end`;

export type MirrorSummary = { instances: number; tasks: number; updatedTasks: number; updatedInstances: number };

async function leaveVersionId(access: Access): Promise<string> {
  let definition = await repo.loadPublishedDefinition(access, LEAVE_CODE);
  if (!definition) {
    await repo.ensureCatalogDefinitions(access, null);
    definition = await repo.loadPublishedDefinition(access, LEAVE_CODE);
  }
  if (!definition) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "No published leave workflow exists." });
  return definition.versionId;
}

export async function mirrorLegacyLeave(access: Access, args: { mode: "backfill" | "shadow"; leaveRequestId?: string | null }): Promise<MirrorSummary> {
  const versionId = await leaveVersionId(access);
  const only = args.leaveRequestId ?? null;
  const results = await tenantTx(access, [
    sqlClient.query(
      `insert into workflow_instances (tenant_id, workflow_version_id, started_by_user_id, definition_code, subject_type, subject_id, state, current_step_key,
          requester_membership_id, requester_employee_id, context, mode, legacy_ref, attributes, completed_at)
       select lr.tenant_id, $2::uuid, coalesce(current_setting('app.user_id', true), 'system'), $3, $4, lr.id::text, ${REQUEST_TO_STATE},
          (select ${LEVEL_TO_STEP.replace(/la\./g, "p.")} from leave_approvals p where p.tenant_id = lr.tenant_id and p.leave_request_id = lr.id and p.status = 'pending' order by p.created_at desc limit 1),
          (select m.id from memberships m where m.tenant_id = lr.tenant_id and m.employee_id = lr.employee_id and m.status = 'active' order by m.created_at limit 1),
          lr.employee_id, jsonb_build_object('days', lr.requested_days::float, 'leaveType', lr.leave_type, 'startsOn', lr.starts_on::text, 'endsOn', lr.ends_on::text),
          $5, 'leave_requests:' || lr.id::text, jsonb_build_object('code', $3::text, 'migrated', true),
          case when lr.status in ('approved','rejected','cancelled') then lr.updated_at end
       from leave_requests lr
       where lr.tenant_id = $1 and ($6::uuid is null or lr.id = $6::uuid)
         and not exists (select 1 from workflow_instances i where i.tenant_id = lr.tenant_id and i.definition_code = $3 and i.subject_type = $4 and i.subject_id = lr.id::text)
       on conflict do nothing
       returning id`,
      [access.tenantId, versionId, LEAVE_CODE, LEAVE_SUBJECT, args.mode, only],
    ),
    sqlClient.query(
      `insert into workflow_tasks (tenant_id, workflow_instance_id, workflow_step_id, step_key, assignee_membership_id, decided_by_membership_id, decided_by_user_id,
          assignment_rule, status, comment, decided_at, legacy_ref, created_at)
       select la.tenant_id, i.id,
          (select s.id from workflow_steps s where s.tenant_id = i.tenant_id and s.workflow_version_id = i.workflow_version_id and s.step_key = ${LEVEL_TO_STEP} limit 1),
          ${LEVEL_TO_STEP}, null,
          (select m.id from memberships m where m.tenant_id = la.tenant_id and m.user_id = la.approver_user_id and m.status = 'active' order by m.created_at limit 1),
          la.approver_user_id, 'legacy', case la.status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'pending' then 'pending' else 'cancelled' end,
          left(la.comment, 1000), la.decided_at, 'leave_approvals:' || la.id::text, la.created_at
       from leave_approvals la
       join workflow_instances i on i.tenant_id = la.tenant_id and i.definition_code = $2 and i.subject_type = $3 and i.subject_id = la.leave_request_id::text
       where la.tenant_id = $1 and i.mode in ('backfill','shadow') and ($4::uuid is null or la.leave_request_id = $4::uuid)
       on conflict do nothing
       returning id`,
      [access.tenantId, LEAVE_CODE, LEAVE_SUBJECT, only],
    ),
    sqlClient.query(
      `update workflow_tasks t set status = case la.status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'pending' then 'pending' else 'cancelled' end,
          decided_by_user_id = la.approver_user_id, decided_at = la.decided_at, comment = left(la.comment, 1000), updated_at = now(),
          decided_by_membership_id = (select m.id from memberships m where m.tenant_id = la.tenant_id and m.user_id = la.approver_user_id and m.status = 'active' order by m.created_at limit 1)
       from leave_approvals la
       where t.tenant_id = $1 and la.tenant_id = t.tenant_id and t.legacy_ref = 'leave_approvals:' || la.id::text
         and ($2::uuid is null or la.leave_request_id = $2::uuid)
         and t.status is distinct from (case la.status when 'approved' then 'approved' when 'rejected' then 'rejected' when 'pending' then 'pending' else 'cancelled' end)
       returning t.id`,
      [access.tenantId, only],
    ),
    sqlClient.query(
      `update workflow_instances i set state = ${REQUEST_TO_STATE}, version = i.version + 1, updated_at = now(),
          completed_at = case when lr.status in ('approved','rejected','cancelled') then coalesce(i.completed_at, now()) end
       from leave_requests lr
       where i.tenant_id = $1 and lr.tenant_id = i.tenant_id and i.definition_code = $2 and i.subject_type = $3 and i.subject_id = lr.id::text
         and i.mode in ('backfill','shadow') and ($4::uuid is null or lr.id = $4::uuid)
         and i.state is distinct from ${REQUEST_TO_STATE}
       returning i.id`,
      [access.tenantId, LEAVE_CODE, LEAVE_SUBJECT, only],
    ),
  ]);
  const count = (index: number) => ((results[index] as unknown[] | undefined) ?? []).length;
  return { instances: count(0), tasks: count(1), updatedTasks: count(2), updatedInstances: count(3) };
}

export type ReconciliationRow = { leaveRequestId: string; legacyStatus: string; engineState: string | null; legacyDecided: number; engineDecided: number; legacyPending: number; enginePending: number };
export type Reconciliation = { checked: number; missingInstances: number; differences: ReconciliationRow[]; equal: boolean };

/**
 * Cut-over gate: for every leave request, the legacy chain and the engine must agree on the terminal
 * state, the number of decisions and the number of open steps.
 */
export async function reconcileLeave(access: Access, args: { limit?: number } = {}): Promise<Reconciliation> {
  const limit = Math.min(Math.max(args.limit ?? 500, 1), 5000);
  const [rows] = await tenantTx(access, [
    sqlClient.query(
      `select lr.id as leave_request_id, lr.status as legacy_status, i.state as engine_state,
          (select count(*)::int from leave_approvals la where la.tenant_id = lr.tenant_id and la.leave_request_id = lr.id and la.status in ('approved','rejected')) as legacy_decided,
          (select count(*)::int from workflow_tasks t where t.tenant_id = lr.tenant_id and t.workflow_instance_id = i.id and t.status in ('approved','rejected')) as engine_decided,
          (select count(*)::int from leave_approvals la where la.tenant_id = lr.tenant_id and la.leave_request_id = lr.id and la.status = 'pending') as legacy_pending,
          (select count(distinct t.step_key)::int from workflow_tasks t where t.tenant_id = lr.tenant_id and t.workflow_instance_id = i.id and t.status = 'pending') as engine_pending
       from leave_requests lr
       left join workflow_instances i on i.tenant_id = lr.tenant_id and i.definition_code = $2 and i.subject_type = $3 and i.subject_id = lr.id::text
       where lr.tenant_id = $1
       order by lr.created_at desc limit $4`,
      [access.tenantId, LEAVE_CODE, LEAVE_SUBJECT, limit],
    ),
  ]);
  const toState = (status: string) => (status === "approved" || status === "rejected" || status === "cancelled" ? status : "in_progress");
  const mapped = (rows as Array<{ leave_request_id: string; legacy_status: string; engine_state: string | null; legacy_decided: number; engine_decided: number; legacy_pending: number; engine_pending: number }>).map((row): ReconciliationRow => ({
    leaveRequestId: row.leave_request_id, legacyStatus: row.legacy_status, engineState: row.engine_state,
    legacyDecided: Number(row.legacy_decided), engineDecided: Number(row.engine_decided), legacyPending: Number(row.legacy_pending), enginePending: Number(row.engine_pending),
  }));
  const differences = mapped.filter((row) => row.engineState === null || row.engineState !== toState(row.legacyStatus) || row.legacyDecided !== row.engineDecided || row.legacyPending !== row.enginePending);
  return { checked: mapped.length, missingInstances: mapped.filter((row) => row.engineState === null).length, differences, equal: differences.length === 0 };
}

export async function runLeaveBackfill(access: Access) {
  enforce(access.context, "tenant.manage", { tenantId: access.tenantId });
  const mirrored = await mirrorLegacyLeave(access, { mode: "backfill" });
  return { mirrored, reconciliation: await reconcileLeave(access) };
}
