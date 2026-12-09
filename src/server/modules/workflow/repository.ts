import "server-only";

import { sqlClient } from "@/lib/db";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { buildCatalog, catalogCodeFor, stepName, studioType, type CatalogCode, type CatalogDefinition } from "./catalog";
import type { ResolverDirectory } from "./engine";
import { stepRuleSchema, type BreachPolicy, type EngineStep, type InstanceContext, type InstanceMode, type InstanceRow, type InstanceState, type StepKind, type TaskRow, type TaskStatus } from "./schema";

/** A lazily executed SQL statement handed to `tenantTx` (the driver types it as `any`). */
export type Statement = unknown;

const MANAGER_CHAIN_DEPTH = 4;

/* ------------------------------------------------------------ definitions */

export type LoadedDefinition = { definitionId: string; versionId: string; version: number; code: string; subjectType: string; name: string; steps: EngineStep[] };

type StepDbRow = { id: string; step_key: string; name: string; kind: string; on_breach: string; position: number | null; sla_minutes: number | null; assignee_rule: unknown };

function toEngineSteps(code: string, rows: StepDbRow[]): EngineStep[] {
  const catalog = buildCatalog().find((entry) => entry.code === code);
  return rows
    .filter((row) => row.kind === "approval" || row.kind === "task" || row.kind === "action")
    .map((row, index): EngineStep | null => {
      const parsed = stepRuleSchema.safeParse(row.assignee_rule);
      const fallback = catalog?.steps.find((candidate) => candidate.key === row.step_key);
      const rule = parsed.success ? parsed.data : fallback?.rule ?? null;
      if (!rule) return null;
      const kind: StepKind = row.kind === "approval" ? "approval" : "task";
      const onBreach: BreachPolicy = row.on_breach === "remind" ? "remind" : "escalate";
      return { id: row.id, key: row.step_key, kind, name: row.name, position: row.position ?? index + 1, slaMinutes: row.sla_minutes, onBreach, rule };
    })
    .filter((step): step is EngineStep => step !== null);
}

/** Published version that new instances pin to (tenant version shadows the seeded default). */
export async function loadPublishedDefinition(access: Access, code: string): Promise<LoadedDefinition | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select d.id as definition_id, d.code, d.subject_type, d.name, v.id as version_id, v.version
      from workflow_definitions d
      join workflow_versions v on v.tenant_id = d.tenant_id and v.workflow_definition_id = d.id and v.published_at is not null
      where d.tenant_id = ${access.tenantId} and d.code = ${code} and d.status = 'active'
      order by v.version desc limit 1
    `,
  ]);
  const head = (rows as Array<{ definition_id: string; code: string; subject_type: string; name: string; version_id: string; version: number }>)[0];
  if (!head) return null;
  return loadVersion(access, head.version_id, { definitionId: head.definition_id, code: head.code, subjectType: head.subject_type, name: head.name, version: head.version });
}

export async function loadVersion(access: Access, versionId: string, meta?: Omit<LoadedDefinition, "versionId" | "steps">): Promise<LoadedDefinition | null> {
  const [headRows, stepRows] = await tenantTx(access, [
    sqlClient`
      select d.id as definition_id, d.code, d.subject_type, d.name, v.version
      from workflow_versions v join workflow_definitions d on d.tenant_id = v.tenant_id and d.id = v.workflow_definition_id
      where v.tenant_id = ${access.tenantId} and v.id = ${versionId} limit 1
    `,
    sqlClient`
      select id, step_key, name, kind, on_breach, position, sla_minutes, assignee_rule
      from workflow_steps where tenant_id = ${access.tenantId} and workflow_version_id = ${versionId}
      order by position asc nulls last, created_at asc
    `,
  ]);
  const head = meta ?? (() => {
    const row = (headRows as Array<{ definition_id: string; code: string; subject_type: string; name: string; version: number }>)[0];
    return row ? { definitionId: row.definition_id, code: row.code, subjectType: row.subject_type, name: row.name, version: row.version } : null;
  })();
  if (!head) return null;
  return { ...head, versionId, steps: toEngineSteps(head.code, stepRows as StepDbRow[]) };
}

function versionStatements(access: Access, definitionId: string, versionId: string, version: number, entry: CatalogDefinition, requestId: string | null): Statement[] {
  const triggerKey = "trigger";
  const meta = {
    description: entry.description,
    engine: true,
    steps: [
      { key: triggerKey, type: "trigger", description: "" },
      ...entry.steps.map((s) => ({ key: s.key, type: studioType(s.kind), description: "" })),
    ],
  };
  const stepIds = entry.steps.map(() => crypto.randomUUID());
  const triggerId = crypto.randomUUID();
  const statements: Statement[] = [
    sqlClient`
      insert into workflow_versions (id, tenant_id, workflow_definition_id, version, definition, published_at)
      values (${versionId}, ${access.tenantId}, ${definitionId}, ${version}, ${JSON.stringify(meta)}::jsonb, now())
    `,
    sqlClient`
      insert into workflow_steps (id, tenant_id, workflow_version_id, step_key, name, kind, on_breach, position, assignee_rule, sla_minutes)
      values (${triggerId}, ${access.tenantId}, ${versionId}, ${triggerKey}, ${entry.trigger}, 'trigger', 'escalate', 0, '{}'::jsonb, null)
    `,
  ];
  entry.steps.forEach((s, index) => {
    statements.push(sqlClient`
      insert into workflow_steps (id, tenant_id, workflow_version_id, step_key, name, kind, on_breach, position, assignee_rule, sla_minutes)
      values (${stepIds[index]}, ${access.tenantId}, ${versionId}, ${s.key}, ${stepName(entry.code, s.key)}, ${s.kind}, ${s.onBreach}, ${index + 1},
        ${JSON.stringify(s.rule)}::jsonb, ${s.slaMinutes})
    `);
  });
  const chain = [triggerId, ...stepIds];
  chain.forEach((fromId, index) => {
    const toId = chain[index + 1] ?? null;
    const target = entry.steps[index];
    statements.push(sqlClient`
      insert into workflow_transitions (tenant_id, workflow_version_id, from_step_id, to_step_id, event, condition, priority)
      values (${access.tenantId}, ${versionId}, ${fromId}, ${toId}, 'approve', ${JSON.stringify(target?.rule.when ?? {})}::jsonb, 100)
    `);
    if (index > 0) {
      statements.push(sqlClient`
        insert into workflow_transitions (tenant_id, workflow_version_id, from_step_id, to_step_id, event, condition, priority)
        values (${access.tenantId}, ${versionId}, ${fromId}, null, 'reject', '{}'::jsonb, 100)
      `);
    }
  });
  statements.push(sqlClient`
    insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
    values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, 'workflow.definition.seed_version',
      'workflow_definition', ${definitionId}, 'Catalog default steps published', ${JSON.stringify({ code: entry.code, version })}::jsonb, ${uuidOrNull(requestId)}::uuid)
  `);
  return statements;
}

export type SeedSummary = { created: string[]; stepsAdded: string[]; unchanged: string[] };

/**
 * Idempotently gives the tenant every catalog definition: creates missing ones (version 1, published)
 * and publishes the seeded steps as a new version for existing definitions (including studio
 * pipelines matched by name) whose latest version has no executable steps.
 */
export async function ensureCatalogDefinitions(access: Access, requestId: string | null = null): Promise<SeedSummary> {
  const [definitionRows, stepCountRows] = await tenantTx(access, [
    sqlClient`select id, code, name, status from workflow_definitions where tenant_id = ${access.tenantId}`,
    sqlClient`
      select v.workflow_definition_id, v.version,
        (select count(*)::int from workflow_steps s where s.tenant_id = v.tenant_id and s.workflow_version_id = v.id and s.kind in ('approval','task','action')) as steps
      from workflow_versions v where v.tenant_id = ${access.tenantId}
    `,
  ]);
  const definitions = definitionRows as Array<{ id: string; code: string; name: string; status: string }>;
  const latest = new Map<string, { version: number; steps: number }>();
  for (const row of stepCountRows as Array<{ workflow_definition_id: string; version: number; steps: number }>) {
    const current = latest.get(row.workflow_definition_id);
    if (!current || row.version > current.version) latest.set(row.workflow_definition_id, { version: row.version, steps: row.steps });
  }
  const summary: SeedSummary = { created: [], stepsAdded: [], unchanged: [] };
  const statements: Statement[] = [];
  const claimed = new Set<CatalogCode>();
  for (const definition of definitions) {
    const code = catalogCodeFor(definition);
    if (!code || claimed.has(code)) continue;
    claimed.add(code);
    const entry = buildCatalog().find((candidate) => candidate.code === code);
    if (!entry) continue;
    const head = latest.get(definition.id);
    if (head && head.steps > 0 && definition.code === code) {
      summary.unchanged.push(code);
      continue;
    }
    // Normalise the code so the engine finds the definition; keep the tenant's name and status.
    statements.push(sqlClient`update workflow_definitions set code = ${code}, status = 'active', updated_at = now() where tenant_id = ${access.tenantId} and id = ${definition.id}`);
    if (head && head.steps > 0) {
      summary.unchanged.push(code);
      continue;
    }
    statements.push(...versionStatements(access, definition.id, crypto.randomUUID(), (head?.version ?? 0) + 1, entry, requestId));
    summary.stepsAdded.push(code);
  }
  for (const entry of buildCatalog()) {
    if (claimed.has(entry.code)) continue;
    const definitionId = crypto.randomUUID();
    statements.push(sqlClient`
      insert into workflow_definitions (id, tenant_id, code, name, subject_type, status)
      values (${definitionId}, ${access.tenantId}, ${entry.code}, ${entry.name}, ${entry.subjectType}, 'active')
      on conflict (tenant_id, code) do nothing
    `);
    statements.push(...versionStatements(access, definitionId, crypto.randomUUID(), 1, entry, requestId));
    summary.created.push(entry.code);
  }
  if (statements.length > 0) await tenantTx(access, statements);
  return summary;
}

/* ------------------------------------------------------------- directory */

export async function employeeForMembership(access: Access, membershipId: string): Promise<string | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`select employee_id from memberships where tenant_id = ${access.tenantId} and id = ${membershipId} limit 1`,
  ]);
  return (rows as Array<{ employee_id: string | null }>)[0]?.employee_id ?? null;
}

export async function membershipForEmployee(access: Access, employeeId: string | null): Promise<string | null> {
  if (!employeeId) return null;
  const [rows] = await tenantTx(access, [
    sqlClient`select id from memberships where tenant_id = ${access.tenantId} and employee_id = ${employeeId} and status = 'active' order by created_at asc limit 1`,
  ]);
  return (rows as Array<{ id: string }>)[0]?.id ?? null;
}

/**
 * Loads the resolver snapshot in one round trip: requester's solid-line manager chain (employee
 * master), department head and HRBP of the requester's org unit, members of the requested roles,
 * active memberships and delegation windows whose scope covers this process.
 */
export async function loadDirectory(access: Access, args: { requesterEmployeeId: string | null; requesterMembershipId: string | null; roles: string[]; delegationScopes: string[] }): Promise<ResolverDirectory> {
  const employeeId = args.requesterEmployeeId;
  const [chainRows, orgRows, roleRows, activeRows, delegationRows] = await tenantTx(access, [
    sqlClient`
      with recursive chain as (
        select e.manager_employee_id as employee_id, 1 as depth from employees e
        where e.tenant_id = ${access.tenantId} and e.id = ${employeeId}::uuid
        union all
        select e.manager_employee_id, c.depth + 1 from chain c
        join employees e on e.tenant_id = ${access.tenantId} and e.id = c.employee_id
        where c.depth < ${MANAGER_CHAIN_DEPTH} and c.employee_id is not null
      )
      select c.depth, (select m.id from memberships m where m.tenant_id = ${access.tenantId} and m.employee_id = c.employee_id and m.status = 'active' order by m.created_at asc limit 1) as membership_id
      from chain c where c.employee_id is not null order by c.depth asc
    `,
    sqlClient`
      select
        (select m.id from memberships m where m.tenant_id = e.tenant_id and m.status = 'active'
           and m.employee_id = coalesce(nullif(d.attributes->>'head_employee_id', '')::uuid, nullif(e.metadata->>'department_head_employee_id', '')::uuid) limit 1) as department_head,
        (select m.id from memberships m where m.tenant_id = e.tenant_id and m.status = 'active'
           and m.employee_id = coalesce(nullif(d.attributes->>'hrbp_employee_id', '')::uuid, nullif(e.metadata->>'hrbp_employee_id', '')::uuid) limit 1) as hrbp
      from employees e
      left join lateral (
        select attributes from departments dd
        where dd.tenant_id = e.tenant_id and e.department is not null
          and (dd.attributes->>'name' = e.department or dd.attributes->>'code' = e.department)
        order by dd.created_at asc limit 1
      ) d on true
      where e.tenant_id = ${access.tenantId} and e.id = ${employeeId}::uuid limit 1
    `,
    sqlClient`
      select r.code, m.id as membership_id from memberships m
      join membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
        and mr.revoked_at is null and mr.valid_from <= now() and (mr.valid_to is null or mr.valid_to > now())
      join roles r on r.id = mr.role_id and r.tenant_id = m.tenant_id and r.status = 'active'
      where m.tenant_id = ${access.tenantId} and m.status = 'active' and r.code = any(${args.roles}::text[])
    `,
    sqlClient`select id from memberships where tenant_id = ${access.tenantId} and status = 'active'`,
    sqlClient`
      select delegator_membership_id, delegate_membership_id from delegation_windows
      where tenant_id = ${access.tenantId} and revoked_at is null and valid_from <= now() and valid_to > now()
        and permission_ceiling && ${args.delegationScopes}::text[]
      order by valid_from asc
    `,
  ]);
  const managerChain: Array<string | null> = [];
  for (const row of chainRows as Array<{ depth: number; membership_id: string | null }>) managerChain[row.depth - 1] = row.membership_id;
  const org = (orgRows as Array<{ department_head: string | null; hrbp: string | null }>)[0];
  const roleMembers: Record<string, string[]> = {};
  for (const row of roleRows as Array<{ code: string; membership_id: string }>) (roleMembers[row.code] ??= []).push(row.membership_id);
  const delegations: Record<string, string> = {};
  for (const row of delegationRows as Array<{ delegator_membership_id: string; delegate_membership_id: string }>) delegations[row.delegator_membership_id] ??= row.delegate_membership_id;
  return {
    requesterMembershipId: args.requesterMembershipId,
    managerChain,
    departmentHead: org?.department_head ?? null,
    hrbp: org?.hrbp ?? null,
    roleMembers,
    activeMemberships: new Set((activeRows as Array<{ id: string }>).map((row) => row.id)),
    delegations,
  };
}

/** Memberships that delegated to `membershipId` right now, for the given scopes. */
export async function delegatorsOf(access: Access, membershipId: string, scopes: string[]): Promise<Set<string>> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select delegator_membership_id from delegation_windows
      where tenant_id = ${access.tenantId} and delegate_membership_id = ${membershipId} and revoked_at is null
        and valid_from <= now() and valid_to > now() and permission_ceiling && ${scopes}::text[]
    `,
  ]);
  return new Set((rows as Array<{ delegator_membership_id: string }>).map((row) => row.delegator_membership_id));
}

/* ------------------------------------------------------- instance / tasks */

type InstanceDbRow = Omit<InstanceRow, "version"> & { version: string | number };

export async function loadInstanceBySubject(access: Access, code: string, subjectType: string, subjectId: string): Promise<InstanceRow | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id, definition_code, subject_type, subject_id, state, current_step_key, requester_membership_id, requester_employee_id,
        context, mode, version, workflow_version_id
      from workflow_instances
      where tenant_id = ${access.tenantId} and definition_code = ${code} and subject_type = ${subjectType} and subject_id = ${subjectId} limit 1
    `,
  ]);
  const row = (rows as InstanceDbRow[])[0];
  return row ? { ...row, version: Number(row.version) } : null;
}

export async function loadInstance(access: Access, instanceId: string): Promise<InstanceRow | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id, definition_code, subject_type, subject_id, state, current_step_key, requester_membership_id, requester_employee_id,
        context, mode, version, workflow_version_id
      from workflow_instances where tenant_id = ${access.tenantId} and id = ${instanceId} and definition_code is not null limit 1
    `,
  ]);
  const row = (rows as InstanceDbRow[])[0];
  return row ? { ...row, version: Number(row.version) } : null;
}

export async function loadTasks(access: Access, instanceId: string): Promise<TaskRow[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id, step_key, status, assignee_membership_id, acting_for_membership_id, decided_by_membership_id, escalation_level, assignment_rule
      from workflow_tasks where tenant_id = ${access.tenantId} and workflow_instance_id = ${instanceId}
      order by created_at asc, id asc
    `,
  ]);
  return (rows as Array<TaskRow & { escalation_level: number | string }>).map((row) => ({ ...row, escalation_level: Number(row.escalation_level) }));
}

export async function loadTask(access: Access, taskId: string): Promise<(TaskRow & { workflow_instance_id: string }) | null> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select id, workflow_instance_id, step_key, status, assignee_membership_id, acting_for_membership_id, decided_by_membership_id, escalation_level, assignment_rule
      from workflow_tasks where tenant_id = ${access.tenantId} and id = ${taskId} limit 1
    `,
  ]);
  const row = (rows as Array<TaskRow & { workflow_instance_id: string; escalation_level: number | string }>)[0];
  return row ? { ...row, escalation_level: Number(row.escalation_level) } : null;
}

/* ------------------------------------------------------ statement builders */

export function insertInstance(access: Access, args: { id: string; definition: LoadedDefinition; subjectType: string; subjectId: string; state: InstanceState; currentStep: string | null; requesterMembershipId: string | null; requesterEmployeeId: string | null; context: InstanceContext; mode: InstanceMode; legacyRef?: string | null }): Statement {
  return sqlClient`
    insert into workflow_instances (id, tenant_id, workflow_version_id, started_by_user_id, definition_code, subject_type, subject_id, state,
      current_step_key, requester_membership_id, requester_employee_id, context, mode, legacy_ref, attributes, completed_at)
    values (${args.id}, ${access.tenantId}, ${args.definition.versionId}, ${access.context.actorUserId}, ${args.definition.code}, ${args.subjectType},
      ${args.subjectId}, ${args.state}, ${args.currentStep}, ${args.requesterMembershipId}::uuid, ${args.requesterEmployeeId}::uuid,
      ${JSON.stringify(args.context)}::jsonb, ${args.mode}, ${args.legacyRef ?? null},
      ${JSON.stringify({ code: args.definition.code, version: args.definition.version })}::jsonb,
      ${args.state === "in_progress" ? null : new Date().toISOString()}::timestamptz)
  `;
}

export function insertTask(access: Access, args: { id: string; instanceId: string; step: EngineStep; assignee: string | null; actingFor: string | null; rule: string; dueAt: Date | null; escalationLevel?: number; status?: TaskStatus; legacyRef?: string | null }): Statement {
  return sqlClient`
    insert into workflow_tasks (id, tenant_id, workflow_instance_id, workflow_step_id, step_key, assignee_membership_id, acting_for_membership_id,
      assignment_rule, status, escalation_level, due_at, legacy_ref)
    values (${args.id}, ${access.tenantId}, ${args.instanceId}, ${args.step.id}::uuid, ${args.step.key}, ${args.assignee}::uuid, ${args.actingFor}::uuid,
      ${args.rule}, ${args.status ?? "pending"}, ${args.escalationLevel ?? 0}, ${args.dueAt ? args.dueAt.toISOString() : null}::timestamptz, ${args.legacyRef ?? null})
  `;
}

export function scheduleSla(access: Access, args: { taskId: string; instanceId: string; kind: "remind" | "escalate"; availableAt: Date }): Statement {
  return sqlClient`
    insert into scheduled_tasks (tenant_id, task_type, payload, available_at, max_attempts)
    values (${access.tenantId}, 'workflow.sla', ${JSON.stringify({ taskId: args.taskId, instanceId: args.instanceId, kind: args.kind })}::jsonb, ${args.availableAt.toISOString()}::timestamptz, 5)
    on conflict do nothing
  `;
}

export function cancelSlaForInstance(access: Access, instanceId: string): Statement {
  return sqlClient`
    update scheduled_tasks set status = 'cancelled', updated_at = now()
    where tenant_id = ${access.tenantId} and task_type = 'workflow.sla' and status = 'pending' and payload->>'instanceId' = ${instanceId}
      and payload->>'taskId' not in (select id::text from workflow_tasks where tenant_id = ${access.tenantId} and workflow_instance_id = ${instanceId}::uuid and status = 'pending')
  `;
}

export function insertActivity(access: Access, instanceId: string, attributes: Record<string, unknown>): Statement {
  return sqlClient`
    insert into workflow_activity (tenant_id, workflow_instance_id, actor_membership_id, attributes)
    values (${access.tenantId}, ${instanceId}, ${access.context.membershipId}::uuid, ${JSON.stringify(attributes)}::jsonb)
  `;
}

export function insertAudit(access: Access, args: { action: string; instanceId: string; reason: string; after: unknown; requestId: string | null }): Statement {
  return sqlClient`
    insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
    values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId}, ${args.action}, 'workflow_instance', ${args.instanceId},
      ${args.reason}, ${JSON.stringify(args.after)}::jsonb, ${uuidOrNull(args.requestId)}::uuid)
  `;
}

export function insertOutbox(access: Access, args: { eventType: string; aggregateType: string; aggregateId: string; payload: Record<string, unknown>; idempotencyKey?: string | null }): Statement {
  return sqlClient`
    insert into transactional_outbox (tenant_id, event_type, aggregate_type, aggregate_id, payload, idempotency_key)
    values (${access.tenantId}, ${args.eventType}, ${args.aggregateType}, ${args.aggregateId}, ${JSON.stringify(args.payload)}::jsonb, ${args.idempotencyKey ?? null})
    on conflict do nothing
  `;
}

export function lockInstance(instanceId: string, expectedVersion: number): Statement {
  return sqlClient`select app.wf_lock_instance(${instanceId}::uuid, ${expectedVersion}::bigint)`;
}

export function assertTaskPending(taskId: string): Statement {
  return sqlClient`select app.wf_assert_task_pending(${taskId}::uuid)`;
}

export function updateInstance(access: Access, args: { instanceId: string; state: InstanceState; currentStep: string | null; expectedVersion: number }): Statement {
  return sqlClient`
    update workflow_instances set state = ${args.state}, current_step_key = ${args.currentStep}, version = version + 1, updated_at = now(),
      completed_at = case when ${args.state} = 'in_progress' then null else now() end
    where tenant_id = ${access.tenantId} and id = ${args.instanceId} and version = ${args.expectedVersion}
  `;
}

export function decideTaskRow(access: Access, args: { taskId: string; status: TaskStatus; comment: string | null; actingFor: string | null }): Statement {
  return sqlClient`
    update workflow_tasks set status = ${args.status}, decided_by_membership_id = ${access.context.membershipId}::uuid, decided_by_user_id = ${access.context.actorUserId},
      acting_for_membership_id = coalesce(${args.actingFor}::uuid, acting_for_membership_id), comment = ${args.comment}, decided_at = now(), updated_at = now()
    where tenant_id = ${access.tenantId} and id = ${args.taskId} and status = 'pending'
  `;
}

export function closeSiblingTasks(access: Access, instanceId: string, exceptTaskId: string, status: "superseded" | "cancelled"): Statement {
  return sqlClient`
    update workflow_tasks set status = ${status}, updated_at = now()
    where tenant_id = ${access.tenantId} and workflow_instance_id = ${instanceId} and status = 'pending' and id <> ${exceptTaskId}
  `;
}

/* -------------------------------------------------------------- policies */

export async function readPolicy(access: Access, code: string, key: string): Promise<unknown> {
  const [rows] = await tenantTx(access, [
    sqlClient`select value from workflow_policies where tenant_id = ${access.tenantId} and definition_code = ${code} and policy_key = ${key} limit 1`,
  ]);
  return (rows as Array<{ value: unknown }>)[0]?.value ?? null;
}

export function upsertPolicy(access: Access, code: string, key: string, value: unknown): Statement {
  return sqlClient`
    insert into workflow_policies (tenant_id, definition_code, policy_key, value, updated_by_membership_id)
    values (${access.tenantId}, ${code}, ${key}, ${JSON.stringify(value)}::jsonb, ${access.context.membershipId}::uuid)
    on conflict (tenant_id, definition_code, policy_key) do update set value = excluded.value, updated_by_membership_id = excluded.updated_by_membership_id, updated_at = now()
  `;
}
