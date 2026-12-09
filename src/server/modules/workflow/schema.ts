import { z } from "zod";

/**
 * Typed contract of the unified workflow engine (ADR-0016). Everything stored in
 * `workflow_steps.assignee_rule` and `workflow_transitions.condition` parses through these schemas,
 * so a tenant-edited version can never carry free SQL, `eval` or an auto-approve rule.
 */

export const APPROVER_RULE_TYPES = ["reporting_manager", "skip_level", "department_head", "hrbp", "role", "named_membership"] as const;

export const approverRuleSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("reporting_manager") }),
  z.object({ type: z.literal("skip_level") }),
  z.object({ type: z.literal("department_head") }),
  z.object({ type: z.literal("hrbp") }),
  z.object({ type: z.literal("role"), role: z.string().trim().regex(/^[a-z0-9-]{2,60}$/) }),
  z.object({ type: z.literal("named_membership"), membershipId: z.guid() }),
]);
export type ApproverRule = z.infer<typeof approverRuleSchema>;

export const GUARD_OPERATORS = ["eq", "neq", "gt", "gte", "lt", "lte", "in"] as const;
export type GuardOperator = (typeof GUARD_OPERATORS)[number];

/** Closed predicate set over the instance context (never SQL). */
export type Guard =
  | { all: Guard[] }
  | { any: Guard[] }
  | { field: string; op: GuardOperator; value: string | number | boolean | Array<string | number> };

const guardLeafSchema = z.object({
  field: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/),
  op: z.enum(GUARD_OPERATORS),
  value: z.union([z.string().max(120), z.number(), z.boolean(), z.array(z.union([z.string().max(120), z.number()])).max(30)]),
});

/**
 * Recursive guard. zod v4 cannot infer a self-referencing union's output type, so the runtime schema is built
 * untyped and exposed once as ZodType<Guard>; the shape mirrors `Guard` exactly and is covered by schema tests.
 */
const guardUnion = z.union([
  z.object({
    get all(): z.ZodArray<z.ZodType<Guard>> {
      return z.array(guardSchema).min(1).max(10);
    },
  }),
  z.object({
    get any(): z.ZodArray<z.ZodType<Guard>> {
      return z.array(guardSchema).min(1).max(10);
    },
  }),
  guardLeafSchema,
]);
export const guardSchema = guardUnion as unknown as z.ZodType<Guard>;

export const STEP_KINDS = ["approval", "task"] as const;
export type StepKind = (typeof STEP_KINDS)[number];
/** SLA breach policy. There is deliberately no "approve" member (owner decision: breach never auto-approves). */
export const BREACH_POLICIES = ["escalate", "remind"] as const;
export type BreachPolicy = (typeof BREACH_POLICIES)[number];

/** Engine metadata persisted in `workflow_steps.assignee_rule`. */
export const stepRuleSchema = z.object({
  approvers: z.array(approverRuleSchema).min(1).max(8),
  /** Step runs only when the guard holds (thresholds: days, amount, band). Absent = always. */
  when: guardSchema.optional(),
  /** Segregation of duties: deciders of these step keys may not decide this step (maker/checker/releaser). */
  distinctFrom: z.array(z.string().regex(/^[a-z0-9_]{1,40}$/)).max(8).default([]),
  /** Escalation chain on breach, tried in order after the rules above. */
  escalateTo: z.array(approverRuleSchema).max(6).default([{ type: "skip_level" }, { type: "role", role: "hr-admin" }]),
});
export type StepRule = z.infer<typeof stepRuleSchema>;

export type EngineStep = {
  id: string | null;
  key: string;
  kind: StepKind;
  name: string;
  position: number;
  slaMinutes: number | null;
  onBreach: BreachPolicy;
  rule: StepRule;
};

export type InstanceState = "in_progress" | "approved" | "rejected" | "cancelled" | "completed";
export type InstanceMode = "engine" | "shadow" | "backfill";
export type TaskStatus = "pending" | "approved" | "rejected" | "cancelled" | "escalated" | "superseded" | "completed";
export type Decision = "approve" | "reject" | "complete";

export type InstanceContext = Record<string, string | number | boolean | null>;

export type TaskRow = {
  id: string;
  step_key: string;
  status: TaskStatus;
  assignee_membership_id: string | null;
  acting_for_membership_id: string | null;
  decided_by_membership_id: string | null;
  escalation_level: number;
  assignment_rule: string;
};

export type InstanceRow = {
  id: string;
  definition_code: string;
  subject_type: string;
  subject_id: string;
  state: InstanceState;
  current_step_key: string | null;
  requester_membership_id: string | null;
  requester_employee_id: string | null;
  context: InstanceContext;
  mode: InstanceMode;
  version: number;
  workflow_version_id: string;
};

export const decideTaskSchema = z
  .object({
    decision: z.enum(["approve", "reject", "complete"]),
    comment: z.string().trim().max(1000).optional(),
    expectedVersion: z.number().int().positive().optional(),
    /** Step data handed to the side-effect consumer (e.g. joiner asset id); bounded strings only. */
    data: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,40}$/), z.string().max(200)).optional(),
  })
  .superRefine((value, context) => {
    if (value.decision === "reject" && (value.comment ?? "").length < 3) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["comment"], message: "required_for_rejection" });
    }
  });
export type DecideTaskInput = z.infer<typeof decideTaskSchema>;

export const ENGINE_MODES = ["legacy", "shadow", "engine"] as const;
export type EngineMode = (typeof ENGINE_MODES)[number];
export const setModeSchema = z.object({ mode: z.enum(ENGINE_MODES) });

/** Task type consumed by the leased worker (`jobs/handlers.ts`). */
export const SLA_TASK_TYPE = "workflow.sla";
export const slaPayloadSchema = z.object({
  taskId: z.guid(),
  instanceId: z.guid(),
  kind: z.enum(["remind", "escalate"]),
});
export type SlaPayload = z.infer<typeof slaPayloadSchema>;
/** Reminder fires at this fraction of the step SLA; escalation at 100 %. */
export const SLA_REMINDER_FRACTION = 0.5;
