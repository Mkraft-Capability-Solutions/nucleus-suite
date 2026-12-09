import messages from "@/locales/en/workflow.json";
import type { ApproverRule, BreachPolicy, Guard, StepKind, StepRule } from "./schema";

/**
 * Seeded platform defaults for the workflow catalog (docs/architecture/lld/NEW_WORKFLOW-CATALOG.md §3-4).
 * They are copied into each tenant as version 1 by `ensureCatalogDefinitions`; tenants override by
 * publishing a new version in the studio. Running instances stay pinned to their version.
 * Step names come from the English locale file (seed text), never from string literals here.
 */

export const CATALOG_CODES = [
  "LEAVE_REQUEST",
  "ATTENDANCE_REGULARIZATION",
  "JOINER_ONBOARDING",
  "PAYROLL_RUN_RELEASE",
  "EXPENSE_CLAIM",
  "JOB_REQUISITION",
  "EXIT_CLEARANCE",
] as const;
export type CatalogCode = (typeof CATALOG_CODES)[number];

/** Threshold defaults (catalog §3); tenant values live in `workflow_policies` (policy_key `thresholds`). */
export const DEFAULT_THRESHOLDS = {
  LEAVE_REQUEST: { hrbpAboveDays: 3, departmentHeadAboveDays: 10 },
  EXPENSE_CLAIM: { departmentHeadAboveMinor: 2_500_000, financeAboveMinor: 10_000_000 },
} as const;

/** Step SLA defaults in minutes (catalog §4). */
const HOURS = 60;
const SLA = { leave: 48 * HOURS, regularization: 24 * HOURS, onboarding: 72 * HOURS, payroll: 24 * HOURS, expense: 72 * HOURS, requisition: 72 * HOURS, clearance: 72 * HOURS } as const;

/** Role codes the resolver falls back to; provisioned by the role-template owner (platform RBAC). */
export const WORKFLOW_ROLES = { hrManager: "hr-manager", hrAdmin: "hr-admin", manager: "manager", financeApprover: "finance-approver", payrollAdmin: "payroll-admin", owner: "owner" } as const;

export type CatalogStep = { key: string; kind: StepKind; slaMinutes: number | null; onBreach: BreachPolicy; rule: StepRule };
export type CatalogDefinition = { code: CatalogCode; subjectType: string; name: string; description: string; trigger: string; steps: CatalogStep[] };

const hrFallback: ApproverRule[] = [{ type: "role", role: WORKFLOW_ROLES.hrManager }, { type: "role", role: WORKFLOW_ROLES.hrAdmin }];
const defaultEscalation: ApproverRule[] = [{ type: "skip_level" }, { type: "role", role: WORKFLOW_ROLES.hrAdmin }, { type: "role", role: WORKFLOW_ROLES.owner }];

function step(key: string, kind: StepKind, slaMinutes: number, approvers: ApproverRule[], extra: { when?: Guard; distinctFrom?: string[]; escalateTo?: ApproverRule[]; onBreach?: BreachPolicy } = {}): CatalogStep {
  return {
    key,
    kind,
    slaMinutes,
    onBreach: extra.onBreach ?? "escalate",
    rule: { approvers, when: extra.when, distinctFrom: extra.distinctFrom ?? [], escalateTo: extra.escalateTo ?? defaultEscalation },
  };
}

function text(code: CatalogCode) {
  const entry = messages.catalog[code];
  return { name: entry.name, description: entry.description, trigger: entry.trigger };
}

export function buildCatalog(thresholds: { leave?: { hrbpAboveDays: number; departmentHeadAboveDays: number }; expense?: { departmentHeadAboveMinor: number; financeAboveMinor: number } } = {}): CatalogDefinition[] {
  const leave = thresholds.leave ?? DEFAULT_THRESHOLDS.LEAVE_REQUEST;
  const expense = thresholds.expense ?? DEFAULT_THRESHOLDS.EXPENSE_CLAIM;
  return [
    {
      code: "LEAVE_REQUEST", subjectType: "leave_request", ...text("LEAVE_REQUEST"),
      steps: [
        step("manager", "approval", SLA.leave, [{ type: "reporting_manager" }, { type: "skip_level" }, ...hrFallback]),
        step("hrbp", "approval", SLA.leave, [{ type: "hrbp" }, ...hrFallback], { when: { field: "days", op: "gt", value: leave.hrbpAboveDays } }),
        step("department_head", "approval", SLA.leave, [{ type: "department_head" }, ...hrFallback], { when: { field: "days", op: "gt", value: leave.departmentHeadAboveDays } }),
      ],
    },
    {
      code: "ATTENDANCE_REGULARIZATION", subjectType: "attendance", ...text("ATTENDANCE_REGULARIZATION"),
      steps: [
        step("supervisor", "approval", SLA.regularization, [{ type: "reporting_manager" }, { type: "skip_level" }, ...hrFallback]),
        step("time_office", "approval", SLA.regularization, [{ type: "role", role: "time-office" }, ...hrFallback]),
      ],
    },
    {
      code: "JOINER_ONBOARDING", subjectType: "employee", ...text("JOINER_ONBOARDING"),
      steps: [
        step("access_provisioning", "task", SLA.onboarding, [{ type: "role", role: "it-admin" }, { type: "role", role: WORKFLOW_ROLES.hrAdmin }, { type: "role", role: WORKFLOW_ROLES.owner }]),
        step("asset_allocation", "task", SLA.onboarding, [{ type: "role", role: "asset-admin" }, { type: "role", role: WORKFLOW_ROLES.hrAdmin }, { type: "role", role: WORKFLOW_ROLES.owner }]),
        step("payroll_setup", "task", SLA.onboarding, [{ type: "role", role: WORKFLOW_ROLES.payrollAdmin }, { type: "role", role: WORKFLOW_ROLES.hrAdmin }, { type: "role", role: WORKFLOW_ROLES.owner }]),
        step("manager_welcome", "task", SLA.onboarding, [{ type: "reporting_manager" }, ...hrFallback], { onBreach: "remind" }),
      ],
    },
    {
      code: "PAYROLL_RUN_RELEASE", subjectType: "payroll_run", ...text("PAYROLL_RUN_RELEASE"),
      steps: [
        step("checker", "approval", SLA.payroll, [{ type: "role", role: WORKFLOW_ROLES.payrollAdmin }, { type: "role", role: WORKFLOW_ROLES.owner }], { escalateTo: [{ type: "role", role: WORKFLOW_ROLES.owner }] }),
        step("finance_release", "approval", SLA.payroll, [{ type: "role", role: WORKFLOW_ROLES.financeApprover }, { type: "role", role: WORKFLOW_ROLES.owner }], { distinctFrom: ["checker"], escalateTo: [{ type: "role", role: WORKFLOW_ROLES.owner }] }),
      ],
    },
    {
      code: "EXPENSE_CLAIM", subjectType: "expense_claim", ...text("EXPENSE_CLAIM"),
      steps: [
        step("manager", "approval", SLA.expense, [{ type: "reporting_manager" }, { type: "skip_level" }, ...hrFallback]),
        step("department_head", "approval", SLA.expense, [{ type: "department_head" }, ...hrFallback], { when: { field: "amountMinor", op: "gt", value: expense.departmentHeadAboveMinor } }),
        step("finance", "approval", SLA.expense, [{ type: "role", role: WORKFLOW_ROLES.financeApprover }, { type: "role", role: WORKFLOW_ROLES.owner }], { when: { field: "amountMinor", op: "gt", value: expense.financeAboveMinor } }),
      ],
    },
    {
      code: "JOB_REQUISITION", subjectType: "requisition", ...text("JOB_REQUISITION"),
      steps: [
        step("department_head", "approval", SLA.requisition, [{ type: "department_head" }, { type: "reporting_manager" }, ...hrFallback]),
        step("hrbp", "approval", SLA.requisition, [{ type: "hrbp" }, ...hrFallback]),
        step("finance", "approval", SLA.requisition, [{ type: "role", role: WORKFLOW_ROLES.financeApprover }, { type: "role", role: WORKFLOW_ROLES.owner }]),
      ],
    },
    {
      code: "EXIT_CLEARANCE", subjectType: "offboarding", ...text("EXIT_CLEARANCE"),
      steps: [
        step("it", "task", SLA.clearance, [{ type: "role", role: "it-admin" }, { type: "role", role: WORKFLOW_ROLES.hrAdmin }, { type: "role", role: WORKFLOW_ROLES.owner }]),
        step("assets", "task", SLA.clearance, [{ type: "role", role: "asset-admin" }, { type: "role", role: WORKFLOW_ROLES.hrAdmin }, { type: "role", role: WORKFLOW_ROLES.owner }]),
        step("finance", "task", SLA.clearance, [{ type: "role", role: WORKFLOW_ROLES.financeApprover }, { type: "role", role: WORKFLOW_ROLES.payrollAdmin }, { type: "role", role: WORKFLOW_ROLES.owner }]),
        step("manager_handover", "task", SLA.clearance, [{ type: "reporting_manager" }, ...hrFallback]),
      ],
    },
  ];
}

export function stepName(code: CatalogCode, key: string): string {
  const steps = messages.catalog[code].steps as Record<string, string>;
  return steps[key] ?? key;
}

/** Existing studio definitions seeded by name before the engine existed map onto catalog codes. */
const LEGACY_NAME_ALIASES: Record<string, CatalogCode> = Object.fromEntries(CATALOG_CODES.map((code) => [messages.catalog[code].name.toLowerCase(), code]));

export function catalogCodeFor(definition: { code: string; name: string }): CatalogCode | null {
  const upper = definition.code.toUpperCase().replace(/-/g, "_");
  if ((CATALOG_CODES as readonly string[]).includes(upper)) return upper as CatalogCode;
  return LEGACY_NAME_ALIASES[definition.name.trim().toLowerCase()] ?? null;
}

/** Studio step type for a catalog step kind (the studio renders `approval` and `action`). */
export function studioType(kind: StepKind): "approval" | "action" {
  return kind === "approval" ? "approval" : "action";
}
