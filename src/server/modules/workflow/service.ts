import "server-only";

import { sqlClient } from "@/lib/db";
import { activityVisibility } from "@/server/identity/visibility";
import { enforce, tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { WORKFLOW_ROLES } from "./catalog";
import {
  authorizeDecision,
  decideOutcome,
  dueAt,
  nextActiveStep,
  plannedPath,
  resolveApprovers,
  resolveEscalation,
  slaTimers,
  WorkflowRuleError,
  type ResolvedAssignee,
  type ResolverDirectory,
} from "./engine";
import * as repo from "./repository";
import type { Statement } from "./repository";
import type { Decision, EngineStep, InstanceContext, InstanceMode, InstanceRow, InstanceState, SlaPayload, TaskRow, TaskStatus } from "./schema";

/**
 * Workflow engine service (ADR-0016). Every transition is planned from reads, then written as ONE
 * `tenantTx` batch: version lock guard, task + instance state, activity, audit, outbox events and SLA
 * timers. Domain modules contribute their own subject statements to the same batch through
 * `SubjectAdapter`s, so the leave status and the engine never diverge. The engine never calls another
 * module's service; cross-module effects run from outbox consumers.
 */

export const WORKFLOW_ADMIN_PERMISSION = "tenant.manage";

/* ------------------------------------------------------- subject adapters */

export type DecisionPlan = {
  instance: InstanceRow;
  task: TaskRow;
  step: EngineStep;
  decision: Decision;
  comment: string | null;
  outcome: { state: InstanceState; nextStep: EngineStep | null };
  newTasks: Array<{ id: string; assignee: ResolvedAssignee; step: EngineStep }>;
  requestId: string | null;
};

export type SubjectAdapter = {
  /** Extra statements (subject status, ledger, legacy dual-write rows) committed with the transition. */
  onDecision(access: Access, plan: DecisionPlan): Promise<Statement[]>;
};

const adapters = new Map<string, SubjectAdapter>();
export function registerSubjectAdapter(code: string, adapter: SubjectAdapter): void {
  adapters.set(code, adapter);
}

/* ------------------------------------------------------------ helpers */

function toHttp(error: unknown): never {
  if (error instanceof WorkflowRuleError) {
    const status = error.code === "TASK_NOT_PENDING" ? 409 : error.code === "NO_ELIGIBLE_APPROVER" || error.code === "INVALID_DECISION" ? 422 : 403;
    throw new HttpError({ status, code: status === 409 ? "VERSION_CONFLICT" : status === 422 ? "POLICY_VIOLATION" : "FORBIDDEN", message: error.message, details: [{ field: "workflow", issue: error.code, messageKey: `workflow.errors.${error.code}` }] });
  }
  const message = error instanceof Error ? error.message : "";
  if (/WF_VERSION_CONFLICT|WF_TASK_NOT_PENDING|WF_NOT_ACTIVE/.test(message)) {
    throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "The request changed while you were deciding. Refresh and retry.", details: [{ field: "workflow", issue: "VERSION_CONFLICT", messageKey: "workflow.errors.VERSION_CONFLICT" }] });
  }
  if (/WF_NOT_FOUND/.test(message)) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  throw error;
}

function rolesIn(steps: readonly EngineStep[]): string[] {
  const roles = new Set<string>([WORKFLOW_ROLES.owner, WORKFLOW_ROLES.hrAdmin, WORKFLOW_ROLES.hrManager]);
  for (const step of steps) for (const rule of [...step.rule.approvers, ...step.rule.escalateTo]) if (rule.type === "role") roles.add(rule.role);
  return [...roles];
}

/** Delegation window scopes that route work for a process code. */
export function delegationScopes(code: string): string[] {
  const legacy: Record<string, string[]> = { LEAVE_REQUEST: ["leave.approve"], ATTENDANCE_REGULARIZATION: ["attendance.write"], PAYROLL_RUN_RELEASE: ["payroll.approve"] };
  return ["workflow", `workflow.${code}`, ...(legacy[code] ?? [])];
}

function resolveOrFallback(step: EngineStep, directory: ResolverDirectory, excluded: Set<string>): ResolvedAssignee[] {
  const primary = resolveApprovers(step.rule.approvers, directory, excluded);
  if (primary.length > 0) return primary;
  // Empty resolution escalates to the tenant workflow administrators, never to the requester.
  return resolveApprovers([{ type: "role", role: WORKFLOW_ROLES.hrAdmin }, { type: "role", role: WORKFLOW_ROLES.owner }], directory, excluded);
}

function taskStatements(access: Access, instanceId: string, code: string, step: EngineStep, assignees: ResolvedAssignee[], now: Date, escalationLevel = 0): { statements: Statement[]; tasks: Array<{ id: string; assignee: ResolvedAssignee; step: EngineStep }> } {
  const statements: Statement[] = [];
  const tasks: Array<{ id: string; assignee: ResolvedAssignee; step: EngineStep }> = [];
  for (const assignee of assignees) {
    const id = crypto.randomUUID();
    tasks.push({ id, assignee, step });
    statements.push(repo.insertTask(access, { id, instanceId, step, assignee: assignee.assignee, actingFor: assignee.actingFor, rule: assignee.rule, dueAt: dueAt(now, step.slaMinutes), escalationLevel }));
    for (const timer of slaTimers(now, step.slaMinutes)) statements.push(repo.scheduleSla(access, { taskId: id, instanceId, kind: timer.kind, availableAt: timer.availableAt }));
    statements.push(repo.insertOutbox(access, {
      eventType: escalationLevel > 0 ? "workflow.task.escalated" : "workflow.task.assigned",
      aggregateType: "workflow_task", aggregateId: id,
      payload: { taskId: id, instanceId, code, stepKey: step.key, stepName: step.name, assigneeMembershipId: assignee.assignee, actingFor: assignee.actingFor, escalationLevel },
      idempotencyKey: `wf-task-${id}`,
    }));
  }
  return { statements, tasks };
}

/* --------------------------------------------------------------- start */

export type StartInput = {
  code: string;
  subjectType: string;
  subjectId: string;
  requesterEmployeeId: string | null;
  requesterMembershipId?: string | null;
  context: InstanceContext;
  mode?: InstanceMode;
  requestId?: string | null;
};

export type StartPlan = { instanceId: string; state: InstanceState; currentStep: string | null; statements: Statement[]; tasks: Array<{ id: string; assigneeMembershipId: string; stepKey: string }>; plannedPath: string[] };

/** Plans a new instance without writing; callers append `statements` to their own transaction. */
export async function planStart(access: Access, input: StartInput, now: Date = new Date()): Promise<StartPlan> {
  let definition = await repo.loadPublishedDefinition(access, input.code);
  if (!definition) {
    await repo.ensureCatalogDefinitions(access, input.requestId ?? null);
    definition = await repo.loadPublishedDefinition(access, input.code);
  }
  if (!definition) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "No published workflow exists for this process." });
  const requesterMembershipId = input.requesterMembershipId ?? (await repo.membershipForEmployee(access, input.requesterEmployeeId));
  const instanceId = crypto.randomUUID();
  const mode = input.mode ?? "engine";
  const path = plannedPath(definition.steps, input.context);
  const first = nextActiveStep(definition.steps, 0, input.context);
  const context: InstanceContext = { ...input.context };
  const statements: Statement[] = [];
  let tasks: StartPlan["tasks"] = [];
  let state: InstanceState = "in_progress";
  if (!first) state = definition.steps.some((s) => s.kind === "approval") ? "approved" : "completed";
  statements.push(repo.insertInstance(access, { id: instanceId, definition, subjectType: input.subjectType, subjectId: input.subjectId, state, currentStep: first?.key ?? null, requesterMembershipId, requesterEmployeeId: input.requesterEmployeeId, context, mode }));
  if (first && mode === "engine") {
    const directory = await repo.loadDirectory(access, { requesterEmployeeId: input.requesterEmployeeId, requesterMembershipId, roles: rolesIn(definition.steps), delegationScopes: delegationScopes(definition.code) });
    const assignees = resolveOrFallback(first, directory, new Set());
    if (assignees.length === 0) toHttp(new WorkflowRuleError("NO_ELIGIBLE_APPROVER", "No eligible approver was found."));
    const planned = taskStatements(access, instanceId, definition.code, first, assignees, now);
    statements.push(...planned.statements);
    tasks = planned.tasks.map((task) => ({ id: task.id, assigneeMembershipId: task.assignee.assignee, stepKey: first.key }));
  }
  statements.push(repo.insertActivity(access, instanceId, { event: "started", code: definition.code, version: definition.version, mode, plannedPath: path, step: first?.key ?? null }));
  statements.push(repo.insertAudit(access, { action: `workflow.${definition.code}.start`, instanceId, reason: "Workflow started", after: { subjectType: input.subjectType, subjectId: input.subjectId, mode, plannedPath: path }, requestId: input.requestId ?? null }));
  statements.push(repo.insertOutbox(access, { eventType: "workflow.started", aggregateType: "workflow_instance", aggregateId: instanceId, payload: { instanceId, code: definition.code, subjectType: input.subjectType, subjectId: input.subjectId, mode }, idempotencyKey: `wf-start-${instanceId}` }));
  if (state !== "in_progress") statements.push(completedEvent(access, { instanceId, code: definition.code, subjectType: input.subjectType, subjectId: input.subjectId, state, requesterEmployeeId: input.requesterEmployeeId, context }));
  return { instanceId, state, currentStep: first?.key ?? null, statements, tasks, plannedPath: path };
}

/** Starts and commits a standalone instance (subjects without their own transaction). Idempotent per subject. */
export async function startWorkflow(access: Access, input: StartInput): Promise<{ instanceId: string; state: InstanceState; created: boolean; tasks: StartPlan["tasks"] }> {
  const existing = await repo.loadInstanceBySubject(access, input.code, input.subjectType, input.subjectId);
  if (existing) return { instanceId: existing.id, state: existing.state, created: false, tasks: [] };
  const plan = await planStart(access, input);
  try {
    await tenantTx(access, plan.statements);
  } catch (error) {
    const raced = await repo.loadInstanceBySubject(access, input.code, input.subjectType, input.subjectId);
    if (raced) return { instanceId: raced.id, state: raced.state, created: false, tasks: [] };
    throw error;
  }
  return { instanceId: plan.instanceId, state: plan.state, created: true, tasks: plan.tasks };
}

function completedEvent(access: Access, args: { instanceId: string; code: string; subjectType: string; subjectId: string; state: InstanceState; requesterEmployeeId: string | null; context: InstanceContext }): Statement {
  return repo.insertOutbox(access, {
    eventType: "workflow.completed", aggregateType: "workflow_instance", aggregateId: args.instanceId,
    payload: { instanceId: args.instanceId, code: args.code, subjectType: args.subjectType, subjectId: args.subjectId, state: args.state, requesterEmployeeId: args.requesterEmployeeId, context: args.context },
    idempotencyKey: `wf-done-${args.instanceId}`,
  });
}

/* -------------------------------------------------------------- decide */

export type DecideArgs = { taskId: string; decision: Decision; comment?: string; expectedVersion?: number; requestId?: string | null; data?: Record<string, string> };
export type DecideResult = { instanceId: string; taskId: string; state: InstanceState; currentStep: string | null; version: number; replayed: boolean; nextTasks: Array<{ id: string; assigneeMembershipId: string; stepKey: string }> };

export async function planDecision(access: Access, args: DecideArgs): Promise<{ plan: DecisionPlan; statements: Statement[]; replay: DecideResult | null }> {
  await import("./subjects");
  const task = await repo.loadTask(access, args.taskId);
  if (!task) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  const instance = await repo.loadInstance(access, task.workflow_instance_id);
  if (!instance) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  const definition = await repo.loadVersion(access, instance.workflow_version_id);
  const step = definition?.steps.find((candidate) => candidate.key === task.step_key);
  if (!definition || !step) throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "The workflow step no longer exists in the pinned version." });
  const decidedStatus: TaskStatus = args.decision === "approve" ? "approved" : args.decision === "reject" ? "rejected" : "completed";
  // Idempotent retry: the same actor repeating the same decision gets the recorded outcome, not a 409.
  if (task.status === decidedStatus && task.decided_by_membership_id === access.context.membershipId) {
    const replay: DecideResult = { instanceId: instance.id, taskId: task.id, state: instance.state, currentStep: instance.current_step_key, version: instance.version, replayed: true, nextTasks: [] };
    return { plan: { instance, task, step, decision: args.decision, comment: args.comment ?? null, outcome: { state: instance.state, nextStep: null }, newTasks: [], requestId: args.requestId ?? null }, statements: [], replay };
  }
  if (args.expectedVersion !== undefined && args.expectedVersion !== instance.version) toHttp(new Error("WF_VERSION_CONFLICT"));
  if (instance.state !== "in_progress") toHttp(new WorkflowRuleError("TASK_NOT_PENDING", "The request is already decided."));
  const allTasks = await repo.loadTasks(access, instance.id);
  const scopes = delegationScopes(instance.definition_code);
  const delegators = await repo.delegatorsOf(access, access.context.membershipId, scopes);
  let authority: { actingFor: string | null; override: boolean };
  let outcome: ReturnType<typeof decideOutcome>;
  try {
    authority = authorizeDecision({
      actor: { membershipId: access.context.membershipId, employeeId: access.context.employeeId ?? (await repo.employeeForMembership(access, access.context.membershipId)), isAdministrator: access.context.permissions.includes(WORKFLOW_ADMIN_PERMISSION), delegatorsOfActor: delegators },
      task, step, allTasks, requesterMembershipId: instance.requester_membership_id, requesterEmployeeId: instance.requester_employee_id,
    });
    outcome = decideOutcome(definition.steps, step, args.decision, instance.context);
  } catch (error) {
    toHttp(error);
  }
  const now = new Date();
  const statements: Statement[] = [repo.lockInstance(instance.id, instance.version), repo.assertTaskPending(task.id), repo.decideTaskRow(access, { taskId: task.id, status: decidedStatus, comment: args.comment ?? null, actingFor: authority.actingFor })];
  let state: InstanceState = "in_progress";
  let nextStep: EngineStep | null = null;
  let newTasks: DecisionPlan["newTasks"] = [];
  if (outcome.kind === "advance") {
    nextStep = outcome.nextStep;
    statements.push(repo.closeSiblingTasks(access, instance.id, task.id, "superseded"));
    const directory = await repo.loadDirectory(access, { requesterEmployeeId: instance.requester_employee_id, requesterMembershipId: instance.requester_membership_id, roles: rolesIn(definition.steps), delegationScopes: scopes });
    const excluded = new Set<string>();
    if (nextStep.kind === "approval") {
      excluded.add(access.context.membershipId);
      for (const other of allTasks) if (other.decided_by_membership_id) excluded.add(other.decided_by_membership_id);
    }
    const assignees = resolveOrFallback(nextStep, directory, excluded);
    if (assignees.length === 0) toHttp(new WorkflowRuleError("NO_ELIGIBLE_APPROVER", "No eligible approver was found for the next step."));
    const planned = taskStatements(access, instance.id, instance.definition_code, nextStep, assignees, now);
    statements.push(...planned.statements);
    newTasks = planned.tasks;
  } else {
    state = outcome.kind;
    statements.push(repo.closeSiblingTasks(access, instance.id, task.id, outcome.kind === "rejected" ? "cancelled" : "superseded"));
  }
  statements.push(repo.updateInstance(access, { instanceId: instance.id, state, currentStep: nextStep?.key ?? null, expectedVersion: instance.version }));
  statements.push(repo.cancelSlaForInstance(access, instance.id));
  const transition = { from: step.key, to: nextStep?.key ?? state, decision: args.decision, actingFor: authority.actingFor, override: authority.override, version: instance.version + 1 };
  statements.push(repo.insertActivity(access, instance.id, { event: "decided", taskId: task.id, ...transition, comment: args.comment ?? null }));
  statements.push(repo.insertAudit(access, { action: `workflow.${instance.definition_code}.${args.decision}`, instanceId: instance.id, reason: args.comment ?? (authority.override ? "Administrator override" : "Decision recorded"), after: transition, requestId: args.requestId ?? null }));
  statements.push(repo.insertOutbox(access, { eventType: "workflow.task.decided", aggregateType: "workflow_task", aggregateId: task.id, payload: { taskId: task.id, instanceId: instance.id, code: instance.definition_code, subjectType: instance.subject_type, subjectId: instance.subject_id, ...transition, data: args.data ?? {} }, idempotencyKey: `wf-decided-${task.id}` }));
  if (state !== "in_progress") statements.push(completedEvent(access, { instanceId: instance.id, code: instance.definition_code, subjectType: instance.subject_type, subjectId: instance.subject_id, state, requesterEmployeeId: instance.requester_employee_id, context: instance.context }));
  const plan: DecisionPlan = { instance, task, step, decision: args.decision, comment: args.comment ?? null, outcome: { state, nextStep }, newTasks, requestId: args.requestId ?? null };
  const adapter = adapters.get(instance.definition_code);
  if (adapter) statements.push(...(await adapter.onDecision(access, plan)));
  return { plan, statements, replay: null };
}

export async function decideTask(access: Access, args: DecideArgs): Promise<DecideResult> {
  const { plan, statements, replay } = await planDecision(access, args);
  if (replay) return replay;
  try {
    await tenantTx(access, statements);
  } catch (error) {
    toHttp(error);
  }
  return {
    instanceId: plan.instance.id, taskId: plan.task.id, state: plan.outcome.state, currentStep: plan.outcome.nextStep?.key ?? null, version: plan.instance.version + 1, replayed: false,
    nextTasks: plan.newTasks.map((task) => ({ id: task.id, assigneeMembershipId: task.assignee.assignee, stepKey: task.step.key })),
  };
}

/* -------------------------------------------------------------- cancel */

export async function cancelInstance(access: Access, instanceId: string, reason: string, requestId: string | null): Promise<{ instanceId: string; state: InstanceState }> {
  const instance = await repo.loadInstance(access, instanceId);
  if (!instance) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  const isRequester = instance.requester_membership_id === access.context.membershipId;
  if (!isRequester) enforce(access.context, WORKFLOW_ADMIN_PERMISSION, { tenantId: access.tenantId });
  if (instance.state !== "in_progress") toHttp(new Error("WF_NOT_ACTIVE"));
  try {
    await tenantTx(access, [
      repo.lockInstance(instance.id, instance.version),
      sqlClient`update workflow_tasks set status = 'cancelled', updated_at = now() where tenant_id = ${access.tenantId} and workflow_instance_id = ${instance.id} and status = 'pending'`,
      repo.updateInstance(access, { instanceId: instance.id, state: "cancelled", currentStep: null, expectedVersion: instance.version }),
      repo.cancelSlaForInstance(access, instance.id),
      repo.insertActivity(access, instance.id, { event: "cancelled", reason }),
      repo.insertAudit(access, { action: `workflow.${instance.definition_code}.cancel`, instanceId: instance.id, reason, after: { from: instance.current_step_key, to: "cancelled" }, requestId }),
      completedEvent(access, { instanceId: instance.id, code: instance.definition_code, subjectType: instance.subject_type, subjectId: instance.subject_id, state: "cancelled", requesterEmployeeId: instance.requester_employee_id, context: instance.context }),
    ]);
  } catch (error) {
    toHttp(error);
  }
  return { instanceId: instance.id, state: "cancelled" };
}

/* ----------------------------------------------------------------- SLA */

export type SlaResult = { action: "skipped" | "reminded" | "escalated" | "stuck"; taskId: string; newTaskIds: string[] };

/**
 * Worker handler for `workflow.sla`. Reminder: notify the assignee. Escalation: hand the task to the
 * next person on the step's escalation chain (skip level, HR admin, owner). A breach NEVER approves:
 * when nobody is eligible the task stays pending and a `workflow.stuck` alert is raised.
 */
export async function processSlaTimer(access: Access, payload: SlaPayload, now: Date = new Date()): Promise<SlaResult> {
  const task = await repo.loadTask(access, payload.taskId);
  if (!task || task.status !== "pending") return { action: "skipped", taskId: payload.taskId, newTaskIds: [] };
  const instance = await repo.loadInstance(access, task.workflow_instance_id);
  if (!instance || instance.state !== "in_progress") return { action: "skipped", taskId: task.id, newTaskIds: [] };
  const definition = await repo.loadVersion(access, instance.workflow_version_id);
  const step = definition?.steps.find((candidate) => candidate.key === task.step_key);
  if (!definition || !step) return { action: "skipped", taskId: task.id, newTaskIds: [] };
  const base = { taskId: task.id, instanceId: instance.id, code: instance.definition_code, stepKey: step.key, stepName: step.name, assigneeMembershipId: task.assignee_membership_id };
  if (payload.kind === "remind" || step.onBreach === "remind") {
    await tenantTx(access, [repo.insertOutbox(access, { eventType: "workflow.task.reminder", aggregateType: "workflow_task", aggregateId: task.id, payload: { ...base, kind: payload.kind }, idempotencyKey: `wf-remind-${task.id}-${payload.kind}` })]);
    return { action: "reminded", taskId: task.id, newTaskIds: [] };
  }
  const allTasks = await repo.loadTasks(access, instance.id);
  const directory = await repo.loadDirectory(access, { requesterEmployeeId: instance.requester_employee_id, requesterMembershipId: instance.requester_membership_id, roles: rolesIn(definition.steps), delegationScopes: delegationScopes(instance.definition_code) });
  const excluded = new Set<string>();
  for (const other of allTasks) {
    if (other.decided_by_membership_id) excluded.add(other.decided_by_membership_id);
    if (other.step_key === step.key && other.assignee_membership_id) excluded.add(other.assignee_membership_id);
  }
  const targets = resolveEscalation(step, directory, excluded, task.escalation_level);
  if (targets.length === 0) {
    await tenantTx(access, [
      repo.insertActivity(access, instance.id, { event: "sla_breach_no_target", taskId: task.id }),
      repo.insertOutbox(access, { eventType: "workflow.stuck", aggregateType: "workflow_instance", aggregateId: instance.id, payload: base, idempotencyKey: `wf-stuck-${task.id}` }),
    ]);
    return { action: "stuck", taskId: task.id, newTaskIds: [] };
  }
  const planned = taskStatements(access, instance.id, instance.definition_code, step, targets, now, task.escalation_level + 1);
  try {
    await tenantTx(access, [
      repo.lockInstance(instance.id, instance.version),
      repo.assertTaskPending(task.id),
      sqlClient`update workflow_tasks set status = 'escalated', updated_at = now() where tenant_id = ${access.tenantId} and id = ${task.id} and status = 'pending'`,
      sqlClient`update workflow_instances set version = version + 1, updated_at = now() where tenant_id = ${access.tenantId} and id = ${instance.id}`,
      ...planned.statements,
      repo.insertActivity(access, instance.id, { event: "escalated", taskId: task.id, to: targets.map((t) => t.assignee), level: task.escalation_level + 1 }),
      repo.insertAudit(access, { action: `workflow.${instance.definition_code}.escalate`, instanceId: instance.id, reason: "SLA breached; escalated (never auto-approved)", after: { from: task.assignee_membership_id, to: targets.map((t) => t.assignee), step: step.key }, requestId: null }),
    ]);
  } catch (error) {
    if (error instanceof Error && /WF_/.test(error.message)) return { action: "skipped", taskId: task.id, newTaskIds: [] };
    throw error;
  }
  return { action: "escalated", taskId: task.id, newTaskIds: planned.tasks.map((t) => t.id) };
}

/* -------------------------------------------------------------- queries */

export type InboxItem = {
  taskId: string; instanceId: string; code: string; processName: string; stepKey: string; stepName: string; kind: string;
  subjectType: string; subjectId: string; context: InstanceContext; dueAt: string | null; actingFor: string | null;
  /** Level of the delegator above the viewer on its reporting line (null when not on it); shown when the name is withheld. */
  actingForLevel: number | null; createdAt: string; version: number;
};

export async function listMyTasks(access: Access, args: { page: number; pageSize: number }): Promise<{ items: InboxItem[]; total: number }> {
  const delegators = [...(await repo.delegatorsOf(access, access.context.membershipId, ["workflow"]))];
  const assignees = [access.context.membershipId, ...delegators];
  const offset = (args.page - 1) * args.pageSize;
  const [countRows, rows] = await tenantTx(access, [
    sqlClient`select count(*)::int as total from workflow_tasks where tenant_id = ${access.tenantId} and status = 'pending' and assignee_membership_id = any(${assignees}::uuid[])`,
    sqlClient`
      select t.id as task_id, t.workflow_instance_id as instance_id, i.definition_code as code, d.name as process_name, t.step_key, s.name as step_name, s.kind,
        i.subject_type, i.subject_id, i.context, t.due_at, t.acting_for_membership_id as acting_for, t.created_at, i.version,
        t.assignee_membership_id
      from workflow_tasks t
      join workflow_instances i on i.tenant_id = t.tenant_id and i.id = t.workflow_instance_id
      join workflow_versions v on v.tenant_id = i.tenant_id and v.id = i.workflow_version_id
      join workflow_definitions d on d.tenant_id = v.tenant_id and d.id = v.workflow_definition_id
      left join workflow_steps s on s.tenant_id = t.tenant_id and s.id = t.workflow_step_id
      where t.tenant_id = ${access.tenantId} and t.status = 'pending' and t.assignee_membership_id = any(${assignees}::uuid[])
      order by t.due_at asc nulls last, t.created_at asc limit ${args.pageSize} offset ${offset}
    `,
  ]);
  // Approver naming: a delegator more than two levels above the viewer is not named; the task stays, with its level.
  const approvers = (rows as unknown[]).length > 0 ? (await activityVisibility(access)).approvers : null;
  const nameable = new Set([access.context.membershipId, ...(approvers?.nameableMembershipIds ?? [])]);
  const named = (id: string | null) => (id && nameable.has(id) ? id : null);
  const levelOf = (id: string | null) => (id && approvers ? approvers.levelByMembership[id] ?? null : null);
  type Row = { task_id: string; instance_id: string; code: string; process_name: string; step_key: string; step_name: string | null; kind: string | null; subject_type: string; subject_id: string; context: InstanceContext; due_at: string | Date | null; acting_for: string | null; created_at: string | Date; version: string | number; assignee_membership_id: string };
  const iso = (value: string | Date | null) => (value === null ? null : new Date(value).toISOString());
  return {
    total: (countRows as Array<{ total: number }>)[0]?.total ?? 0,
    items: (rows as Row[]).map((row) => ({
      taskId: row.task_id, instanceId: row.instance_id, code: row.code, processName: row.process_name, stepKey: row.step_key, stepName: row.step_name ?? row.step_key, kind: row.kind ?? "approval",
      subjectType: row.subject_type, subjectId: row.subject_id, context: row.context, dueAt: iso(row.due_at),
      actingFor: named(row.assignee_membership_id !== access.context.membershipId ? row.assignee_membership_id : row.acting_for),
      actingForLevel: levelOf(row.assignee_membership_id !== access.context.membershipId ? row.assignee_membership_id : row.acting_for), createdAt: iso(row.created_at) ?? "", version: Number(row.version),
    })),
  };
}

export async function getInstanceDetail(access: Access, instanceId: string) {
  const instance = await repo.loadInstance(access, instanceId);
  if (!instance) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  const involved = instance.requester_membership_id === access.context.membershipId || access.context.permissions.includes(WORKFLOW_ADMIN_PERMISSION);
  const tasks = await repo.loadTasks(access, instanceId);
  if (!involved && !tasks.some((task) => task.assignee_membership_id === access.context.membershipId || task.decided_by_membership_id === access.context.membershipId)) {
    throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  }
  const definition = await repo.loadVersion(access, instance.workflow_version_id);
  return { instance, steps: definition?.steps.map((step) => ({ key: step.key, name: step.name, kind: step.kind, slaMinutes: step.slaMinutes })) ?? [], plannedPath: definition ? plannedPath(definition.steps, instance.context) : [], tasks: await redactTasksAbove(access, tasks) };
}

/** A task as shown to a viewer: approver identities withheld beyond the naming rule, with their level instead. */
export type VisibleTaskRow = TaskRow & { assignee_level: number | null; decided_by_level: number | null };

/**
 * Approver naming on the approval history (owner decision 2026-11-29, src/server/identity/visibility-policy.ts):
 * the step and its status always stay; the assignee, acting-for and decider are named when the viewer may see that
 * member's activity or the member is at most two levels above the viewer on its reporting line. Anyone higher is
 * withheld and carries only its level ("Awaiting approval · level 3"). Ids come only from this tenant.
 */
export async function redactTasksAbove(access: Access, tasks: TaskRow[]): Promise<VisibleTaskRow[]> {
  if (tasks.length === 0) return [];
  const { approvers } = await activityVisibility(access);
  const nameable = new Set([access.context.membershipId, ...approvers.nameableMembershipIds]);
  const keep = (id: string | null) => (id && nameable.has(id) ? id : null);
  const levelOf = (id: string | null) => (id ? approvers.levelByMembership[id] ?? null : null);
  return tasks.map((task) => ({
    ...task,
    assignee_membership_id: keep(task.assignee_membership_id),
    acting_for_membership_id: keep(task.acting_for_membership_id),
    decided_by_membership_id: keep(task.decided_by_membership_id),
    assignee_level: levelOf(task.assignee_membership_id),
    decided_by_level: levelOf(task.decided_by_membership_id),
  }));
}

/* ---------------------------------------------------------- admin/flags */

export async function engineMode(access: Access, code: string): Promise<"legacy" | "shadow" | "engine"> {
  const value = await repo.readPolicy(access, code, "mode");
  return value === "legacy" || value === "shadow" ? value : "engine";
}

export async function setEngineMode(access: Access, code: string, mode: "legacy" | "shadow" | "engine", requestId: string | null): Promise<{ code: string; mode: string }> {
  enforce(access.context, WORKFLOW_ADMIN_PERMISSION, { tenantId: access.tenantId });
  await tenantTx(access, [
    repo.upsertPolicy(access, code, "mode", mode),
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'workflow.mode.set', 'workflow_policy', ${code},
        'Engine mode changed', ${JSON.stringify({ mode })}::jsonb, ${uuidOrNull(requestId)}::uuid)
    `,
  ]);
  return { code, mode };
}

export async function seedCatalog(access: Access, requestId: string | null) {
  enforce(access.context, WORKFLOW_ADMIN_PERMISSION, { tenantId: access.tenantId });
  return repo.ensureCatalogDefinitions(access, requestId);
}
