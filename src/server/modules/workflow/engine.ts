import type {
  ApproverRule,
  EngineStep,
  Guard,
  InstanceContext,
  TaskRow,
} from "./schema";
import { SLA_REMINDER_FRACTION } from "./schema";

/**
 * Pure core of the workflow engine: guard evaluation, step selection, approver resolution with
 * delegation and exclusions, SLA timer computation and decision authorization. No I/O, so every
 * rule is unit-tested with fixtures and a fake clock.
 */

export class WorkflowRuleError extends Error {
  constructor(readonly code: "SELF_APPROVAL" | "PROXY_SELF_APPROVAL" | "REPEAT_APPROVER" | "SEGREGATION_OF_DUTIES" | "NOT_ASSIGNEE" | "TASK_NOT_PENDING" | "NO_ELIGIBLE_APPROVER" | "INVALID_DECISION", message: string) {
    super(message);
  }
}

/* ---------------------------------------------------------------- guards */

function compare(actual: InstanceContext[string] | undefined, op: Exclude<Guard, { all: Guard[] } | { any: Guard[] }>["op"], expected: Exclude<Guard, { all: Guard[] } | { any: Guard[] }>["value"]): boolean {
  if (actual === undefined || actual === null) return false;
  switch (op) {
    case "eq":
      return actual === expected;
    case "neq":
      return actual !== expected;
    case "gt":
      return typeof actual === "number" && typeof expected === "number" && actual > expected;
    case "gte":
      return typeof actual === "number" && typeof expected === "number" && actual >= expected;
    case "lt":
      return typeof actual === "number" && typeof expected === "number" && actual < expected;
    case "lte":
      return typeof actual === "number" && typeof expected === "number" && actual <= expected;
    case "in":
      return Array.isArray(expected) && (typeof actual === "string" || typeof actual === "number") && expected.includes(actual);
    default: {
      const exhaustive: never = op;
      return exhaustive;
    }
  }
}

export function evaluateGuard(guard: Guard | undefined, context: InstanceContext): boolean {
  if (!guard) return true;
  if ("all" in guard) return guard.all.every((inner) => evaluateGuard(inner, context));
  if ("any" in guard) return guard.any.some((inner) => evaluateGuard(inner, context));
  return compare(context[guard.field], guard.op, guard.value);
}

/** First step after `afterPosition` whose `when` guard holds; null = chain complete. */
export function nextActiveStep(steps: readonly EngineStep[], afterPosition: number, context: InstanceContext): EngineStep | null {
  const ordered = [...steps].sort((a, b) => a.position - b.position);
  return ordered.find((step) => step.position > afterPosition && evaluateGuard(step.rule.when, context)) ?? null;
}

/** The step keys the engine would run for this context (shadow reconciliation and studio preview). */
export function plannedPath(steps: readonly EngineStep[], context: InstanceContext): string[] {
  return [...steps].sort((a, b) => a.position - b.position).filter((step) => evaluateGuard(step.rule.when, context)).map((step) => step.key);
}

/* ------------------------------------------------------- approver resolver */

/** Snapshot of everything the resolver needs, loaded once by the repository. */
export type ResolverDirectory = {
  requesterMembershipId: string | null;
  /** Manager chain of the requester: index 0 = solid-line manager, 1 = skip level, ... (membership ids, null when unlinked). */
  managerChain: Array<string | null>;
  departmentHead: string | null;
  hrbp: string | null;
  roleMembers: Record<string, string[]>;
  activeMemberships: ReadonlySet<string>;
  /** Active delegation windows: delegator membership -> delegate membership (scope already filtered). */
  delegations: Record<string, string>;
};

export type ResolvedAssignee = { assignee: string; actingFor: string | null; rule: string };

function candidatesFor(rule: ApproverRule, directory: ResolverDirectory, chainOffset: number): string[] {
  switch (rule.type) {
    case "reporting_manager": {
      const value = directory.managerChain[chainOffset];
      return value ? [value] : [];
    }
    case "skip_level": {
      const value = directory.managerChain[chainOffset + 1];
      return value ? [value] : [];
    }
    case "department_head":
      return directory.departmentHead ? [directory.departmentHead] : [];
    case "hrbp":
      return directory.hrbp ? [directory.hrbp] : [];
    case "role":
      return [...(directory.roleMembers[rule.role] ?? [])].sort();
    case "named_membership":
      return [rule.membershipId];
    default: {
      const exhaustive: never = rule;
      return exhaustive;
    }
  }
}

export function ruleLabel(rule: ApproverRule): string {
  return rule.type === "role" ? `role:${rule.role}` : rule.type;
}

/**
 * Ordered rules, first rule yielding at least one eligible person wins. Excluded: the requester, the
 * requester's own delegate (proxy self-approval), every prior decider and SoD-conflicting deciders.
 * An approver with an active delegation window is replaced by the delegate (acting_for recorded).
 */
export function resolveApprovers(
  rules: readonly ApproverRule[],
  directory: ResolverDirectory,
  excluded: ReadonlySet<string>,
  chainOffset = 0,
): ResolvedAssignee[] {
  const blocked = new Set(excluded);
  if (directory.requesterMembershipId) {
    blocked.add(directory.requesterMembershipId);
    const requesterDelegate = directory.delegations[directory.requesterMembershipId];
    if (requesterDelegate) blocked.add(requesterDelegate);
  }
  for (const rule of rules) {
    const resolved: ResolvedAssignee[] = [];
    const seen = new Set<string>();
    for (const candidate of candidatesFor(rule, directory, chainOffset)) {
      if (!directory.activeMemberships.has(candidate) || blocked.has(candidate)) continue;
      const delegate = directory.delegations[candidate];
      const usable = delegate && directory.activeMemberships.has(delegate) && !blocked.has(delegate) ? delegate : candidate;
      if (seen.has(usable)) continue;
      seen.add(usable);
      resolved.push({ assignee: usable, actingFor: usable === candidate ? null : candidate, rule: ruleLabel(rule) });
    }
    if (resolved.length > 0) return resolved;
  }
  return [];
}

/** Escalation target: the step's escalation chain, excluding the current assignees. */
export function resolveEscalation(step: EngineStep, directory: ResolverDirectory, excluded: ReadonlySet<string>, level: number): ResolvedAssignee[] {
  return resolveApprovers(step.rule.escalateTo, directory, excluded, level);
}

/* -------------------------------------------------------------- SLA timers */

export type SlaTimer = { kind: "remind" | "escalate"; availableAt: Date };

export function slaTimers(createdAt: Date, slaMinutes: number | null): SlaTimer[] {
  if (!slaMinutes || slaMinutes <= 0) return [];
  const start = createdAt.getTime();
  return [
    { kind: "remind", availableAt: new Date(start + Math.round(slaMinutes * SLA_REMINDER_FRACTION) * 60_000) },
    { kind: "escalate", availableAt: new Date(start + slaMinutes * 60_000) },
  ];
}

export function dueAt(createdAt: Date, slaMinutes: number | null): Date | null {
  return slaMinutes ? new Date(createdAt.getTime() + slaMinutes * 60_000) : null;
}

/* ------------------------------------------------- decision authorization */

export type DecisionActor = {
  membershipId: string;
  employeeId: string | null;
  /** Workflow administrator acting on behalf of the assignee (audited as override). */
  isAdministrator: boolean;
  /** Memberships that have delegated to this actor right now. */
  delegatorsOfActor: ReadonlySet<string>;
};

export type DecisionAuthority = { actingFor: string | null; override: boolean };

/**
 * Enforces INV-SEC-02 and SoD before any write: never self, never the requester's delegate, never a
 * repeat decider in one chain, never a decider of a `distinctFrom` step; the actor must be the
 * assignee, a delegate of the assignee, or an administrator override.
 */
export function authorizeDecision(args: {
  actor: DecisionActor;
  task: TaskRow;
  step: EngineStep;
  allTasks: readonly TaskRow[];
  requesterMembershipId: string | null;
  requesterEmployeeId: string | null;
}): DecisionAuthority {
  const { actor, task, step, allTasks } = args;
  if (task.status !== "pending") throw new WorkflowRuleError("TASK_NOT_PENDING", "The task is already decided.");
  if (actor.membershipId === args.requesterMembershipId || (actor.employeeId && actor.employeeId === args.requesterEmployeeId)) {
    throw new WorkflowRuleError("SELF_APPROVAL", "Self-approval is not permitted at any level.");
  }
  if (args.requesterMembershipId && actor.delegatorsOfActor.has(args.requesterMembershipId)) {
    throw new WorkflowRuleError("PROXY_SELF_APPROVAL", "Proxy self-approval through delegation is not permitted.");
  }
  const decided = allTasks.filter((other) => other.id !== task.id && other.decided_by_membership_id);
  // Approval chains need distinct approvers; owned work tasks (onboarding, clearance) may share an owner.
  if (step.kind === "approval" && decided.some((other) => other.decided_by_membership_id === actor.membershipId && other.status !== "escalated")) {
    throw new WorkflowRuleError("REPEAT_APPROVER", "The same actor cannot approve twice in one chain.");
  }
  if (step.rule.distinctFrom.length > 0 && decided.some((other) => step.rule.distinctFrom.includes(other.step_key) && other.decided_by_membership_id === actor.membershipId)) {
    throw new WorkflowRuleError("SEGREGATION_OF_DUTIES", "This step must be decided by a different person than the earlier steps.");
  }
  if (task.assignee_membership_id === actor.membershipId) return { actingFor: task.acting_for_membership_id, override: false };
  if (task.assignee_membership_id && actor.delegatorsOfActor.has(task.assignee_membership_id)) return { actingFor: task.assignee_membership_id, override: false };
  if (actor.isAdministrator) return { actingFor: task.assignee_membership_id, override: true };
  throw new WorkflowRuleError("NOT_ASSIGNEE", "This task is assigned to someone else.");
}

/* ------------------------------------------------------- transition plan */

export type TransitionOutcome =
  | { kind: "advance"; nextStep: EngineStep }
  | { kind: "approved" }
  | { kind: "rejected" }
  | { kind: "completed" };

export function decideOutcome(steps: readonly EngineStep[], current: EngineStep, decision: "approve" | "reject" | "complete", context: InstanceContext): TransitionOutcome {
  if (current.kind === "approval" && decision === "complete") throw new WorkflowRuleError("INVALID_DECISION", "Approval steps take approve or reject.");
  if (current.kind === "task" && decision !== "complete") throw new WorkflowRuleError("INVALID_DECISION", "Task steps are completed, not approved.");
  if (decision === "reject") return { kind: "rejected" };
  const next = nextActiveStep(steps, current.position, context);
  if (next) return { kind: "advance", nextStep: next };
  return steps.some((step) => step.kind === "approval") ? { kind: "approved" } : { kind: "completed" };
}
