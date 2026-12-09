import { describe, expect, it } from "vitest";
import { buildCatalog, catalogCodeFor } from "./catalog";
import {
  authorizeDecision,
  decideOutcome,
  evaluateGuard,
  nextActiveStep,
  plannedPath,
  resolveApprovers,
  resolveEscalation,
  slaTimers,
  WorkflowRuleError,
  type DecisionActor,
  type ResolverDirectory,
} from "./engine";
import { stepRuleSchema, type EngineStep, type TaskRow } from "./schema";

const M = { requester: "m-req", manager: "m-mgr", skip: "m-skip", hrbp: "m-hrbp", head: "m-head", hr1: "m-hr1", hr2: "m-hr2", admin: "m-admin", owner: "m-owner", delegate: "m-del", finance: "m-fin", payroll: "m-pay" } as const;

function directory(overrides: Partial<ResolverDirectory> = {}): ResolverDirectory {
  return {
    requesterMembershipId: M.requester,
    managerChain: [M.manager, M.skip],
    departmentHead: M.head,
    hrbp: M.hrbp,
    roleMembers: { "hr-manager": [M.hr1, M.hr2], "hr-admin": [M.admin], owner: [M.owner], "finance-approver": [M.finance], "payroll-admin": [M.payroll] },
    activeMemberships: new Set(Object.values(M)),
    delegations: {},
    ...overrides,
  };
}

function engineSteps(code: string): EngineStep[] {
  const entry = buildCatalog().find((candidate) => candidate.code === code);
  if (!entry) throw new Error(`missing ${code}`);
  return entry.steps.map((step, index) => ({ id: `s-${step.key}`, key: step.key, kind: step.kind, name: step.key, position: index + 1, slaMinutes: step.slaMinutes, onBreach: step.onBreach, rule: step.rule }));
}

function task(overrides: Partial<TaskRow>): TaskRow {
  return { id: "t1", step_key: "manager", status: "pending", assignee_membership_id: M.manager, acting_for_membership_id: null, decided_by_membership_id: null, escalation_level: 0, assignment_rule: "reporting_manager", ...overrides };
}

const actor = (membershipId: string, extra: Partial<DecisionActor> = {}): DecisionActor => ({ membershipId, employeeId: null, isAdministrator: false, delegatorsOfActor: new Set(), ...extra });

describe("guards and thresholds (catalog §3)", () => {
  const leave = engineSteps("LEAVE_REQUEST");
  it("routes short leave to the manager only, 4-10 days to manager + HRBP, >10 days to all three", () => {
    expect(plannedPath(leave, { days: 2 })).toEqual(["manager"]);
    expect(plannedPath(leave, { days: 3 })).toEqual(["manager"]);
    expect(plannedPath(leave, { days: 5 })).toEqual(["manager", "hrbp"]);
    expect(plannedPath(leave, { days: 11 })).toEqual(["manager", "hrbp", "department_head"]);
  });
  it("evaluates nested all/any/in predicates and fails closed on missing fields", () => {
    expect(evaluateGuard({ all: [{ field: "a", op: "gte", value: 2 }, { any: [{ field: "t", op: "in", value: ["LOP", "SAB"] }, { field: "x", op: "eq", value: true }] }] }, { a: 2, t: "LOP" })).toBe(true);
    expect(evaluateGuard({ field: "missing", op: "neq", value: 1 }, {})).toBe(false);
  });
  it("rejects free-form guards and auto-approve breach rules at the schema boundary", () => {
    expect(stepRuleSchema.safeParse({ approvers: [{ type: "sql", text: "select 1" }] }).success).toBe(false);
    expect(stepRuleSchema.safeParse({ approvers: [{ type: "reporting_manager" }], when: { field: "days", op: "eval", value: 1 } }).success).toBe(false);
  });
  it("selects the next active step after the current one", () => {
    expect(nextActiveStep(leave, 1, { days: 2 })).toBeNull();
    expect(nextActiveStep(leave, 1, { days: 12 })?.key).toBe("hrbp");
  });
});

describe("approver resolver", () => {
  const leave = engineSteps("LEAVE_REQUEST");
  const manager = leave[0]!;
  it("resolves the solid-line manager first", () => {
    expect(resolveApprovers(manager.rule.approvers, directory(), new Set())).toEqual([{ assignee: M.manager, actingFor: null, rule: "reporting_manager" }]);
  });
  it("falls through to skip level, then HR managers, when the manager is unlinked or excluded", () => {
    expect(resolveApprovers(manager.rule.approvers, directory({ managerChain: [null, M.skip] }), new Set())[0]?.assignee).toBe(M.skip);
    expect(resolveApprovers(manager.rule.approvers, directory({ managerChain: [] }), new Set()).map((r) => r.assignee)).toEqual([M.hr1, M.hr2]);
  });
  it("never assigns the requester (self) even when they are their own manager or an HR manager", () => {
    const resolved = resolveApprovers(manager.rule.approvers, directory({ managerChain: [M.requester], roleMembers: { "hr-manager": [M.requester, M.hr1] } }), new Set());
    expect(resolved.map((r) => r.assignee)).toEqual([M.hr1]);
  });
  it("property: across every rule and directory permutation the requester and prior approvers are never assigned", () => {
    const pool = Object.values(M);
    for (let seed = 0; seed < 200; seed += 1) {
      const pick = (offset: number) => pool[(seed * 7 + offset * 3) % pool.length] ?? null;
      const dir = directory({ requesterMembershipId: pick(0), managerChain: [pick(1), pick(2)], departmentHead: pick(3), hrbp: pick(4), roleMembers: { "hr-manager": [pick(5) ?? M.hr1, pick(6) ?? M.hr2], "hr-admin": [pick(7) ?? M.admin], owner: [M.owner] } });
      const prior = new Set<string>([pick(8) ?? M.owner]);
      for (const step of leave) {
        for (const r of resolveApprovers(step.rule.approvers, dir, prior)) {
          expect(r.assignee).not.toBe(dir.requesterMembershipId);
          expect(prior.has(r.assignee)).toBe(false);
        }
      }
    }
  });
  it("routes to an active delegate and records acting_for; the requester's own delegate is excluded", () => {
    expect(resolveApprovers(manager.rule.approvers, directory({ delegations: { [M.manager]: M.delegate } }), new Set())).toEqual([{ assignee: M.delegate, actingFor: M.manager, rule: "reporting_manager" }]);
    const proxied = resolveApprovers(manager.rule.approvers, directory({ delegations: { [M.requester]: M.manager } }), new Set());
    expect(proxied[0]?.assignee).toBe(M.skip);
  });
  it("ignores inactive memberships (leavers) and moves on", () => {
    const active = new Set<string>(Object.values(M).filter((m) => m !== M.manager));
    expect(resolveApprovers(manager.rule.approvers, directory({ activeMemberships: active }), new Set())[0]?.assignee).toBe(M.skip);
  });
  it("escalates up the chain: skip level, then HR admin, then owner", () => {
    expect(resolveEscalation(manager, directory(), new Set([M.manager]), 0)[0]?.assignee).toBe(M.skip);
    expect(resolveEscalation(manager, directory({ managerChain: [M.manager] }), new Set([M.manager]), 0)[0]?.assignee).toBe(M.admin);
  });
});

describe("SLA timers (fake clock)", () => {
  it("schedules a reminder at 50 % and escalation at 100 % of the step SLA", () => {
    const start = new Date("2026-11-01T09:00:00.000Z");
    const timers = slaTimers(start, 48 * 60);
    expect(timers.map((t) => [t.kind, t.availableAt.toISOString()])).toEqual([["remind", "2026-11-02T09:00:00.000Z"], ["escalate", "2026-11-03T09:00:00.000Z"]]);
    expect(slaTimers(start, null)).toEqual([]);
  });
  it("catalog never configures a breach that approves", () => {
    for (const entry of buildCatalog()) for (const step of entry.steps) expect(["escalate", "remind"]).toContain(step.onBreach);
  });
});

describe("decision authorization (INV-SEC-02, SoD)", () => {
  const leave = engineSteps("LEAVE_REQUEST");
  const manager = leave[0]!;
  const base = { step: manager, requesterMembershipId: M.requester, requesterEmployeeId: "e-req" };
  it("lets the assignee decide", () => {
    expect(authorizeDecision({ ...base, actor: actor(M.manager), task: task({}), allTasks: [task({})] })).toEqual({ actingFor: null, override: false });
  });
  it("blocks self-approval by membership and by employee link", () => {
    expect(() => authorizeDecision({ ...base, actor: actor(M.requester, { isAdministrator: true }), task: task({}), allTasks: [] })).toThrow(WorkflowRuleError);
    expect(() => authorizeDecision({ ...base, actor: actor(M.hr1, { employeeId: "e-req", isAdministrator: true }), task: task({}), allTasks: [] })).toThrow(/Self-approval/);
  });
  it("blocks proxy self-approval through a delegation from the requester", () => {
    expect(() => authorizeDecision({ ...base, actor: actor(M.manager, { delegatorsOfActor: new Set([M.requester]) }), task: task({}), allTasks: [] })).toThrow(/Proxy/);
  });
  it("blocks a repeat approver in one chain", () => {
    const prior = task({ id: "t0", status: "approved", decided_by_membership_id: M.hrbp });
    expect(() => authorizeDecision({ ...base, step: leave[1]!, actor: actor(M.hrbp), task: task({ step_key: "hrbp", assignee_membership_id: M.hrbp }), allTasks: [prior] })).toThrow(/twice/);
  });
  it("accepts a delegate of the assignee and records acting_for", () => {
    expect(authorizeDecision({ ...base, actor: actor(M.delegate, { delegatorsOfActor: new Set([M.manager]) }), task: task({}), allTasks: [] })).toEqual({ actingFor: M.manager, override: false });
  });
  it("rejects a non-assignee and allows an audited administrator override", () => {
    expect(() => authorizeDecision({ ...base, actor: actor(M.hr1), task: task({}), allTasks: [] })).toThrow(/assigned to someone else/);
    expect(authorizeDecision({ ...base, actor: actor(M.admin, { isAdministrator: true }), task: task({}), allTasks: [] })).toEqual({ actingFor: M.manager, override: true });
  });
  it("rejects deciding a closed task", () => {
    expect(() => authorizeDecision({ ...base, actor: actor(M.manager), task: task({ status: "approved" }), allTasks: [] })).toThrow(/already decided/);
  });
  it("payroll release requires a third distinct person (maker, checker, releaser)", () => {
    const payroll = engineSteps("PAYROLL_RUN_RELEASE");
    const release = payroll[1]!;
    const checked = task({ id: "c", step_key: "checker", status: "approved", decided_by_membership_id: M.payroll });
    const pending = task({ id: "r", step_key: "finance_release", assignee_membership_id: M.payroll });
    expect(() => authorizeDecision({ step: release, actor: actor(M.payroll, { isAdministrator: true }), task: pending, allTasks: [checked], requesterMembershipId: M.requester, requesterEmployeeId: null })).toThrow(WorkflowRuleError);
    expect(() => authorizeDecision({ step: release, actor: actor(M.requester, { isAdministrator: true }), task: pending, allTasks: [checked], requesterMembershipId: M.requester, requesterEmployeeId: null })).toThrow(/Self/);
    expect(authorizeDecision({ step: release, actor: actor(M.finance), task: task({ id: "r", step_key: "finance_release", assignee_membership_id: M.finance }), allTasks: [checked], requesterMembershipId: M.requester, requesterEmployeeId: null }).override).toBe(false);
  });
});

describe("state machine transitions (golden)", () => {
  const leave = engineSteps("LEAVE_REQUEST");
  it.each([
    [2, "manager", "approve", "approved"],
    [5, "manager", "approve", "advance:hrbp"],
    [5, "hrbp", "approve", "approved"],
    [12, "hrbp", "approve", "advance:department_head"],
    [12, "department_head", "approve", "approved"],
    [12, "manager", "reject", "rejected"],
  ] as const)("days=%s at %s on %s -> %s", (days, stepKey, decision, expected) => {
    const step = leave.find((s) => s.key === stepKey)!;
    const outcome = decideOutcome(leave, step, decision, { days });
    expect(outcome.kind === "advance" ? `advance:${outcome.nextStep.key}` : outcome.kind).toBe(expected);
  });
  it("task steps complete (onboarding) and refuse approve", () => {
    const joiner = engineSteps("JOINER_ONBOARDING");
    expect(decideOutcome(joiner, joiner[3]!, "complete", {}).kind).toBe("completed");
    expect(() => decideOutcome(joiner, joiner[0]!, "approve", {})).toThrow(WorkflowRuleError);
    expect(() => decideOutcome(leave, leave[0]!, "complete", {})).toThrow(WorkflowRuleError);
  });
});

describe("catalog", () => {
  it("maps legacy studio definitions by name onto catalog codes", () => {
    expect(catalogCodeFor({ code: "WF-001", name: "Leave approval" })).toBe("LEAVE_REQUEST");
    expect(catalogCodeFor({ code: "EXIT-CLEARANCE", name: "Anything" })).toBe("EXIT_CLEARANCE");
    expect(catalogCodeFor({ code: "CUSTOM", name: "Custom flow" })).toBeNull();
  });
  it("every seeded step has a valid rule and an SLA", () => {
    for (const entry of buildCatalog()) {
      expect(entry.steps.length).toBeGreaterThan(0);
      for (const step of entry.steps) {
        expect(stepRuleSchema.safeParse(step.rule).success).toBe(true);
        expect(step.slaMinutes).toBeGreaterThan(0);
      }
    }
  });
});
