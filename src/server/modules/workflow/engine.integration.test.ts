import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Workflow engine against a real, throwaway LOCAL Postgres migrated with db/migrations (0000-0065).
 * Opt-in: TEST_LOCAL_PG_URL (non-local hosts are refused). Synthetic tenants are created and removed.
 * Covers: leave on engine end to end (dual-write + ledger + outbox), self-approval block, idempotent retry,
 * concurrent double-decide, SLA escalation (never approves), delegation routing, consumers (calendar) with
 * dedupe, shadow/backfill reconciliation equality, cross-tenant isolation (service + RLS as app_runtime).
 */
const URL_VALUE = process.env.TEST_LOCAL_PG_URL?.trim() ?? "";
const LOCAL = (() => {
  try {
    return ["localhost", "127.0.0.1", "::1", "[::1]"].includes(new URL(URL_VALUE).hostname);
  } catch {
    return false;
  }
})();
const ENABLED = URL_VALUE !== "" && LOCAL;

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.hoisted(() => {
  const url = process.env.TEST_LOCAL_PG_URL?.trim();
  if (url) {
    process.env.DATABASE_URL = url;
    process.env.MIGRATION_DATABASE_DRIVER = "postgres";
  }
});

type AccessShape = { tenantId: string; context: { actorUserId: string; membershipId: string; tenantId: string; employeeId: string | null; permissions: string[]; roles: string[] } };
type Tenant = { id: string; members: Record<string, { userId: string; membershipId: string; employeeId: string }>; access: (who: string, admin?: boolean) => AccessShape };

const PEOPLE = ["requester", "manager", "skip", "hr", "delegate", "owner"] as const;

describe.skipIf(!ENABLED)("workflow engine integration (TEST_LOCAL_PG_URL)", { timeout: 300_000 }, () => {
  const db = new Client({ connectionString: URL_VALUE });
  const tenants: Tenant[] = [];

  async function makeTenant(): Promise<Tenant> {
    const id = randomUUID();
    const slug = `wf-${id.slice(0, 8)}`;
    await db.query(`insert into tenants (id, name, slug) values ($1, $2, $2)`, [id, slug]);
    const roleIds: Record<string, string> = {};
    for (const code of ["owner", "hr-manager", "hr-admin", "manager"]) {
      const roleId = randomUUID();
      roleIds[code] = roleId;
      await db.query(`insert into roles (id, tenant_id, code, name) values ($1, $2, $3, $3)`, [roleId, id, code]);
    }
    const members: Tenant["members"] = {};
    const employeeIds: Record<string, string> = {};
    for (const person of PEOPLE) {
      const userId = randomUUID();
      const employeeId = randomUUID();
      const personId = randomUUID();
      employeeIds[person] = employeeId;
      await db.query(`insert into "user" (id, name, email) values ($1, $2, $3)`, [userId, person, `${person}-${userId}@example.test`]);
      await db.query(`insert into people (id, tenant_id) values ($1, $2)`, [personId, id]);
      await db.query(
        `insert into employees (id, tenant_id, employee_code, first_name, last_name, designation, department, location, joining_date, person_id)
         values ($1, $2, $3, $4, 'Test', 'Staff', 'Operations', 'HQ', '2024-01-01', $5)`,
        [employeeId, id, `${person.toUpperCase()}-${id.slice(0, 4)}`, person, personId],
      );
      const membershipId = randomUUID();
      await db.query(`insert into memberships (id, tenant_id, user_id, role, status, employee_id) values ($1, $2, $3, 'member', 'active', $4)`, [membershipId, id, userId, employeeId]);
      members[person] = { userId, membershipId, employeeId };
    }
    await db.query(`update employees set manager_employee_id = $1 where id = $2`, [employeeIds.manager, employeeIds.requester]);
    await db.query(`update employees set manager_employee_id = $1 where id = $2`, [employeeIds.skip, employeeIds.manager]);
    const grant = async (person: string, role: string) => db.query(`insert into membership_roles (tenant_id, membership_id, role_id) values ($1, $2, $3)`, [id, members[person]!.membershipId, roleIds[role]]);
    await grant("owner", "owner");
    await grant("hr", "hr-manager");
    await grant("hr", "hr-admin");
    await grant("manager", "manager");
    const access = (who: string, admin = false): AccessShape => ({
      tenantId: id,
      context: { actorUserId: members[who]!.userId, membershipId: members[who]!.membershipId, tenantId: id, employeeId: members[who]!.employeeId, permissions: ["leave.read", "leave.approve", ...(admin ? ["tenant.manage"] : [])], roles: ["test"] },
    });
    return { id, members, access };
  }

  async function leaveRequest(tenant: Tenant, days: number, status = "pending_supervisor"): Promise<string> {
    const typeId = randomUUID();
    await db.query(`insert into leave_types (id, tenant_id, attributes) values ($1, $2, '{"code":"CL"}')`, [typeId, tenant.id]);
    const id = randomUUID();
    const ends = new Date(Date.UTC(2026, 10, 2 + days - 1)).toISOString().slice(0, 10);
    await db.query(
      `insert into leave_requests (id, tenant_id, employee_id, leave_type, starts_on, ends_on, requested_days, status, leave_type_id) values ($1, $2, $3, 'CL', '2026-11-02', $4, $5, $6, $7)`,
      [id, tenant.id, tenant.members.requester!.employeeId, ends, days, status, typeId],
    );
    await db.query(`insert into leave_ledger_entries (tenant_id, employee_id, leave_request_id, leave_type_id, attributes) values ($1, $2, $3, $4, $5)`, [tenant.id, tenant.members.requester!.employeeId, id, typeId, JSON.stringify({ kind: "reserve", days, leave_type: "CL" })]);
    return id;
  }

  async function startLeave(tenant: Tenant, days: number) {
    const { startWorkflow } = await import("./service");
    const id = await leaveRequest(tenant, days);
    await db.query(`insert into leave_approvals (tenant_id, leave_request_id, level, status) values ($1, $2, 'supervisor', 'pending')`, [tenant.id, id]);
    const started = await startWorkflow(tenant.access("requester") as never, { code: "LEAVE_REQUEST", subjectType: "leave_request", subjectId: id, requesterEmployeeId: tenant.members.requester!.employeeId, context: { days, leaveType: "CL", startsOn: "2026-11-02", endsOn: "2026-11-02" } });
    return { leaveId: id, ...started };
  }

  beforeAll(async () => {
    await db.connect();
    tenants.push(await makeTenant(), await makeTenant());
    const { ensureCatalogDefinitions } = await import("./repository");
    for (const tenant of tenants) await ensureCatalogDefinitions(tenant.access("owner", true) as never);
  }, 300_000);

  afterAll(async () => {
    const { pool } = await import("@/lib/db");
    for (const tenant of tenants) {
      await db.query(`delete from scheduled_tasks where tenant_id = $1`, [tenant.id]);
      for (const table of ["asset_assignments", "onboarding_tasks", "onboarding_instances", "onboarding_templates", "outbox_consumer_receipts", "notification_deliveries", "notifications", "transactional_outbox", "workflow_tasks", "workflow_activity", "workflow_instances", "workflow_policies", "workflow_transitions", "workflow_steps", "workflow_versions", "workflow_definitions", "audit_events", "attendance_days", "employments", "worker_categories", "legal_entities", "attendance_regularizations", "attendance_entries", "attendance_policies", "leave_ledger_entries", "leave_approvals", "leave_requests", "leave_types", "delegation_windows", "membership_roles", "memberships", "roles", "employees", "people"]) {
        await db.query(`delete from ${table} where tenant_id = $1`, [tenant.id]);
      }
      await db.query(`delete from "user" where id = any($1::text[])`, [Object.values(tenant.members).map((m) => m.userId)]);
      await db.query(`delete from tenants where id = $1`, [tenant.id]);
    }
    await db.end();
    await pool.end();
  }, 300_000);

  it("seeds every catalog definition once, with executable steps (studio sees real steps)", async () => {
    const [a] = tenants;
    const { ensureCatalogDefinitions } = await import("./repository");
    const again = await ensureCatalogDefinitions(a!.access("owner", true) as never);
    expect(again.created).toEqual([]);
    expect(again.stepsAdded).toEqual([]);
    const steps = await db.query(`select d.code, count(s.id)::int as steps from workflow_definitions d join workflow_versions v on v.workflow_definition_id = d.id join workflow_steps s on s.workflow_version_id = v.id and s.kind <> 'trigger' where d.tenant_id = $1 group by d.code`, [a!.id]);
    expect(steps.rows.length).toBe(7);
    for (const row of steps.rows) expect(row.steps).toBeGreaterThan(0);
  });

  it("adds seeded steps to a pre-engine studio pipeline that had none", async () => {
    const [, b] = tenants;
    await db.query(`delete from workflow_definitions where tenant_id = $1 and code = 'EXPENSE_CLAIM'`, [b!.id]);
    const defId = randomUUID();
    await db.query(`insert into workflow_definitions (id, tenant_id, code, name, subject_type, status) values ($1, $2, 'WF-EXP', 'Expense approval', 'expense_claim', 'draft')`, [defId, b!.id]);
    await db.query(`insert into workflow_versions (tenant_id, workflow_definition_id, version, definition) values ($1, $2, 1, '{}')`, [b!.id, defId]);
    const { ensureCatalogDefinitions } = await import("./repository");
    const summary = await ensureCatalogDefinitions(b!.access("owner", true) as never);
    expect(summary.stepsAdded).toContain("EXPENSE_CLAIM");
    const rows = await db.query(`select v.version, count(s.id) filter (where s.kind = 'approval')::int as approvals from workflow_versions v left join workflow_steps s on s.workflow_version_id = v.id where v.workflow_definition_id = $1 group by v.version order by v.version`, [defId]);
    expect(rows.rows).toEqual([{ version: 1, approvals: 0 }, { version: 2, approvals: 3 }]);
  });

  it("runs leave on the engine: manager approves -> leave approved, legacy row dual-written, ledger debit, leave.approved outbox", async () => {
    const [a] = tenants;
    const started = await startLeave(a!, 2);
    expect(started.tasks).toHaveLength(1);
    expect(started.tasks[0]!.assigneeMembershipId).toBe(a!.members.manager!.membershipId);
    const { decideTask } = await import("./service");
    const result = await decideTask(a!.access("manager") as never, { taskId: started.tasks[0]!.id, decision: "approve", comment: "ok" });
    expect(result.state).toBe("approved");
    const leave = await db.query(`select status from leave_requests where id = $1`, [started.leaveId]);
    expect(leave.rows[0].status).toBe("approved");
    const legacy = await db.query(`select level, status, approver_user_id from leave_approvals where leave_request_id = $1`, [started.leaveId]);
    expect(legacy.rows).toEqual([{ level: "supervisor", status: "approved", approver_user_id: a!.members.manager!.userId }]);
    const ledger = await db.query(`select attributes->>'kind' as kind from leave_ledger_entries where leave_request_id = $1 order by created_at`, [started.leaveId]);
    expect(ledger.rows.map((r) => r.kind)).toEqual(["reserve", "debit"]);
    const events = await db.query(`select event_type from transactional_outbox where tenant_id = $1 and aggregate_id = $2`, [a!.id, started.leaveId]);
    expect(events.rows.map((r) => r.event_type)).toContain("leave.approved");
    const audit = await db.query(`select action from audit_events where tenant_id = $1 and entity_id = $2`, [a!.id, started.instanceId]);
    expect(audit.rows.map((r) => r.action)).toEqual(expect.arrayContaining(["workflow.LEAVE_REQUEST.start", "workflow.LEAVE_REQUEST.approve"]));

    // Idempotent retry by the same actor: replayed, no second write.
    const retry = await decideTask(a!.access("manager") as never, { taskId: started.tasks[0]!.id, decision: "approve", comment: "ok" });
    expect(retry.replayed).toBe(true);
    const debits = await db.query(`select count(*)::int as n from leave_ledger_entries where leave_request_id = $1 and attributes->>'kind' = 'debit'`, [started.leaveId]);
    expect(debits.rows[0].n).toBe(1);
  });

  it("linked event: leave.approved marks the attendance calendar once (consumer dedupe)", async () => {
    const [a] = tenants;
    const { dispatchToConsumers } = await import("./consumers");
    const event = (await db.query(`select id, tenant_id, event_type, aggregate_type, aggregate_id, payload, attempts from transactional_outbox where tenant_id = $1 and event_type = 'leave.approved' limit 1`, [a!.id])).rows[0];
    const first = await dispatchToConsumers(a!.access("owner", true) as never, event);
    expect(first.find((o) => o.consumer === "attendance.leave_calendar")).toEqual({ consumer: "attendance.leave_calendar", status: "succeeded" });
    const second = await dispatchToConsumers(a!.access("owner", true) as never, event);
    expect(second.every((o) => o.status === "skipped_duplicate" || o.status === "dead")).toBe(true);
    const days = await db.query(`select attendance_date::text as d, status from attendance_days where tenant_id = $1 and employee_id = $2`, [a!.id, a!.members.requester!.employeeId]);
    expect(days.rows).toContainEqual({ d: "2026-11-02", status: "leave" });
  });

  it("routes 5-day leave manager -> HRBP fallback, blocks self-approval and repeat approver", async () => {
    const [a] = tenants;
    const started = await startLeave(a!, 5);
    const { decideTask } = await import("./service");
    await expect(decideTask(a!.access("requester", true) as never, { taskId: started.tasks[0]!.id, decision: "approve" })).rejects.toMatchObject({ status: 403 });
    const step1 = await decideTask(a!.access("manager") as never, { taskId: started.tasks[0]!.id, decision: "approve" });
    expect(step1.state).toBe("in_progress");
    expect(step1.currentStep).toBe("hrbp");
    expect(step1.nextTasks.map((t) => t.assigneeMembershipId)).toEqual([a!.members.hr!.membershipId]);
    const status = await db.query(`select status from leave_requests where id = $1`, [started.leaveId]);
    expect(status.rows[0].status).toBe("pending_hod");
    await expect(decideTask(a!.access("manager", true) as never, { taskId: step1.nextTasks[0]!.id, decision: "approve" })).rejects.toMatchObject({ status: 403 });
    const rejected = await decideTask(a!.access("hr") as never, { taskId: step1.nextTasks[0]!.id, decision: "reject", comment: "Team at minimum strength" });
    expect(rejected.state).toBe("rejected");
    const ledger = await db.query(`select attributes->>'kind' as kind from leave_ledger_entries where leave_request_id = $1 order by created_at`, [started.leaveId]);
    expect(ledger.rows.map((r) => r.kind)).toEqual(["reserve", "release"]);
  });

  it("concurrent double decision: exactly one wins, the other gets 409", async () => {
    const [a] = tenants;
    const started = await startLeave(a!, 1);
    const { decideTask } = await import("./service");
    const results = await Promise.allSettled([
      decideTask(a!.access("manager") as never, { taskId: started.tasks[0]!.id, decision: "approve" }),
      decideTask(a!.access("hr", true) as never, { taskId: started.tasks[0]!.id, decision: "reject", comment: "conflicting" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const failure = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect(failure.reason).toMatchObject({ status: 409 });
  });

  it("SLA breach escalates to the skip level with fake clock and never approves", async () => {
    const [a] = tenants;
    const started = await startLeave(a!, 2);
    const timers = await db.query(`select payload->>'kind' as kind, available_at from scheduled_tasks where tenant_id = $1 and payload->>'taskId' = $2 order by available_at`, [a!.id, started.tasks[0]!.id]);
    expect(timers.rows.map((r) => r.kind)).toEqual(["remind", "escalate"]);
    const { processSlaTimer } = await import("./service");
    const remind = await processSlaTimer(a!.access("owner", true) as never, { taskId: started.tasks[0]!.id, instanceId: started.instanceId, kind: "remind" }, new Date("2026-11-04T00:00:00Z"));
    expect(remind.action).toBe("reminded");
    const escalated = await processSlaTimer(a!.access("owner", true) as never, { taskId: started.tasks[0]!.id, instanceId: started.instanceId, kind: "escalate" }, new Date("2026-11-05T00:00:00Z"));
    expect(escalated.action).toBe("escalated");
    const tasks = await db.query(`select status, assignee_membership_id, escalation_level from workflow_tasks where workflow_instance_id = $1 order by created_at, escalation_level`, [started.instanceId]);
    expect(tasks.rows).toEqual([
      { status: "escalated", assignee_membership_id: a!.members.manager!.membershipId, escalation_level: 0 },
      { status: "pending", assignee_membership_id: a!.members.skip!.membershipId, escalation_level: 1 },
    ]);
    const instance = await db.query(`select state from workflow_instances where id = $1`, [started.instanceId]);
    expect(instance.rows[0].state).toBe("in_progress");
    const replay = await processSlaTimer(a!.access("owner", true) as never, { taskId: started.tasks[0]!.id, instanceId: started.instanceId, kind: "escalate" });
    expect(replay.action).toBe("skipped");
  });

  it("delegation window routes new tasks to the delegate with acting_for", async () => {
    const [a] = tenants;
    await db.query(
      `insert into delegation_windows (tenant_id, delegator_membership_id, delegate_membership_id, permission_ceiling, reason, valid_from, valid_to) values ($1, $2, $3, '{workflow}', 'Annual leave', now() - interval '1 hour', now() + interval '1 day')`,
      [a!.id, a!.members.manager!.membershipId, a!.members.delegate!.membershipId],
    );
    const started = await startLeave(a!, 1);
    const row = await db.query(`select assignee_membership_id, acting_for_membership_id from workflow_tasks where id = $1`, [started.tasks[0]!.id]);
    expect(row.rows[0]).toEqual({ assignee_membership_id: a!.members.delegate!.membershipId, acting_for_membership_id: a!.members.manager!.membershipId });
    const { decideTask } = await import("./service");
    const done = await decideTask(a!.access("delegate") as never, { taskId: started.tasks[0]!.id, decision: "approve" });
    expect(done.state).toBe("approved");
    await db.query(`delete from delegation_windows where tenant_id = $1`, [a!.id]);
  });

  it("backfill/shadow mirror of legacy leave_approvals reconciles with zero differences", async () => {
    const [, b] = tenants;
    const legacyId = await leaveRequest(b!, 12, "pending_hr");
    await db.query(`insert into leave_approvals (tenant_id, leave_request_id, level, status, approver_user_id, decided_at) values ($1, $2, 'supervisor', 'approved', $3, now()), ($1, $2, 'hod', 'approved', $4, now())`, [b!.id, legacyId, b!.members.manager!.userId, b!.members.hr!.userId]);
    await db.query(`insert into leave_approvals (tenant_id, leave_request_id, level, status) values ($1, $2, 'hr_head', 'pending')`, [b!.id, legacyId]);
    const { mirrorLegacyLeave, reconcileLeave } = await import("./leave-migration");
    const access = b!.access("owner", true) as never;
    const first = await mirrorLegacyLeave(access, { mode: "backfill" });
    expect(first.instances).toBeGreaterThanOrEqual(1);
    expect(first.tasks).toBe(3);
    expect((await reconcileLeave(access)).equal).toBe(true);
    const again = await mirrorLegacyLeave(access, { mode: "backfill" });
    expect(again).toEqual({ instances: 0, tasks: 0, updatedTasks: 0, updatedInstances: 0 });
    await db.query(`update leave_approvals set status = 'approved', decided_at = now() where leave_request_id = $1 and level = 'hr_head'`, [legacyId]);
    await db.query(`update leave_requests set status = 'approved' where id = $1`, [legacyId]);
    expect((await reconcileLeave(access)).equal).toBe(false);
    await mirrorLegacyLeave(access, { mode: "backfill", leaveRequestId: legacyId });
    expect((await reconcileLeave(access)).equal).toBe(true);
  });

  it("P2: regularization on the engine: supervisor then time office (HR fallback) -> approved, day_regularized emitted", async () => {
    const [a] = tenants;
    const policyId = randomUUID();
    const entryId = randomUUID();
    const regId = randomUUID();
    await db.query(`insert into attendance_policies (id, tenant_id) values ($1, $2)`, [policyId, a!.id]);
    await db.query(`insert into attendance_entries (id, tenant_id, attendance_policy_id, employee_id, attributes) values ($1, $2, $3, $4, '{"date":"2026-11-03"}')`, [entryId, a!.id, policyId, a!.members.requester!.employeeId]);
    await db.query(`insert into attendance_regularizations (id, tenant_id, attendance_entry_id, attributes) values ($1, $2, $3, '{"status":"submitted","date":"2026-11-03","kind":"missing-punch"}')`, [regId, a!.id, entryId]);
    const { startWorkflow, decideTask } = await import("./service");
    const started = await startWorkflow(a!.access("requester") as never, { code: "ATTENDANCE_REGULARIZATION", subjectType: "attendance_regularization", subjectId: regId, requesterEmployeeId: a!.members.requester!.employeeId, context: { kind: "missing-punch", date: "2026-11-03" } });
    expect(started.tasks[0]!.assigneeMembershipId).toBe(a!.members.manager!.membershipId);
    const step1 = await decideTask(a!.access("manager") as never, { taskId: started.tasks[0]!.id, decision: "approve" });
    expect(step1.currentStep).toBe("time_office");
    expect((await db.query(`select attributes->>'status' as s from attendance_regularizations where id = $1`, [regId])).rows[0].s).toBe("supervisor_approved");
    const step2 = await decideTask(a!.access("hr") as never, { taskId: step1.nextTasks[0]!.id, decision: "approve" });
    expect(step2.state).toBe("approved");
    expect((await db.query(`select attributes->>'status' as s from attendance_regularizations where id = $1`, [regId])).rows[0].s).toBe("approved");
    const event = (await db.query(`select id, tenant_id, event_type, aggregate_type, aggregate_id, payload, attempts from transactional_outbox where tenant_id = $1 and event_type = 'attendance.day_regularized' and aggregate_id = $2`, [a!.id, regId])).rows[0];
    const { dispatchToConsumers } = await import("./consumers");
    const outcomes = await dispatchToConsumers(a!.access("owner", true) as never, event);
    expect(outcomes).toContainEqual({ consumer: "attendance.regularized_day", status: "succeeded" });
    expect((await db.query(`select status from attendance_days where tenant_id = $1 and employee_id = $2 and attendance_date = '2026-11-03'`, [a!.id, a!.members.requester!.employeeId])).rows[0].status).toBe("present");
  });

  it("P3: employee.joined -> onboarding record + owned tasks; side effects; gate activates only after required tasks", async () => {
    const [a] = tenants;
    const jurisdiction = (await db.query(`select id from jurisdictions limit 1`)).rows[0];
    if (!jurisdiction) throw new Error("local DB has no jurisdictions; seed reference data first");
    const entityId = randomUUID();
    await db.query(`insert into legal_entities (id, tenant_id, jurisdiction_id, code, legal_name, currency_code, root_group_id) values ($1, $2, $3, 'LE1', 'Test Entity', 'INR', $1)`, [entityId, a!.id, jurisdiction.id]);
    const joiner = a!.members.requester!;
    await db.query(`update employees set status = 'onboarding' where id = $1`, [joiner.employeeId]);
    const eventId = randomUUID();
    await db.query(`insert into transactional_outbox (id, tenant_id, event_type, aggregate_type, aggregate_id, payload) values ($1, $2, 'employee.joined', 'employee', $3, $4)`, [eventId, a!.id, joiner.employeeId, JSON.stringify({ employeeId: joiner.employeeId })]);
    const { dispatchToConsumers } = await import("./consumers");
    const system = a!.access("owner", true);
    system.context.permissions.push("employee.write", "employee.read");
    const dispatch = async (type: string) => {
      const rows = (await db.query(`select id, tenant_id, event_type, aggregate_type, aggregate_id, payload, attempts from transactional_outbox where tenant_id = $1 and event_type = $2 and status = 'pending' and not exists (select 1 from outbox_consumer_receipts r where r.outbox_event_id = transactional_outbox.id) order by created_at`, [a!.id, type])).rows;
      for (const row of rows) for (const outcome of await dispatchToConsumers(system as never, row)) expect(outcome.status).not.toBe("failed");
    };
    await dispatch("employee.joined");
    const onboarding = (await db.query(`select id, workflow_instance_id from onboarding_instances where tenant_id = $1 and employee_id = $2`, [a!.id, joiner.employeeId])).rows[0];
    expect(onboarding.workflow_instance_id).toBeTruthy();
    const mirrored = (await db.query(`select attributes->>'key' as key from onboarding_tasks where onboarding_instance_id = $1 and attributes->>'workflow_step' = 'true' order by created_at`, [onboarding.id])).rows.map((r) => r.key);
    expect(mirrored).toEqual(["access_provisioning", "asset_allocation", "payroll_setup", "manager_welcome"]);
    const { decideTask } = await import("./service");
    const pending = async () => (await db.query(`select id, step_key, assignee_membership_id from workflow_tasks where workflow_instance_id = $1 and status = 'pending'`, [onboarding.workflow_instance_id])).rows[0];
    await expect(decideTask(a!.access("hr") as never, { taskId: (await pending()).id, decision: "approve" })).rejects.toMatchObject({ status: 422 });
    for (const who of ["hr", "hr", "hr", "manager"]) {
      const task = await pending();
      await decideTask(a!.access(who, true) as never, { taskId: task.id, decision: "complete", comment: "done" });
      await dispatch("workflow.task.decided");
    }
    await dispatch("workflow.completed");
    expect((await db.query(`select metadata->>'payroll_setup' as p, status from employees where id = $1`, [joiner.employeeId])).rows[0]).toEqual({ p: "done", status: "onboarding" });
    const { completeOnboardingTask } = await import("@/server/lifecycle/service");
    const day1 = (await db.query(`select id from onboarding_tasks where onboarding_instance_id = $1 and attributes->>'status' = 'pending' and (attributes->>'required')::boolean`, [onboarding.id])).rows;
    let last: { employeeActivated: boolean } | null = null;
    for (const task of day1) last = await completeOnboardingTask(system as never, task.id, undefined, "req");
    expect(last?.employeeActivated).toBe(true);
    expect((await db.query(`select status from employees where id = $1`, [joiner.employeeId])).rows[0].status).toBe("active");
  });

  it("isolates tenants: tenant B cannot load or decide tenant A tasks; RLS hides them from app_runtime", async () => {
    const [a, b] = tenants;
    const started = await startLeave(a!, 1);
    const { decideTask } = await import("./service");
    await expect(decideTask(b!.access("owner", true) as never, { taskId: started.tasks[0]!.id, decision: "approve" })).rejects.toMatchObject({ status: 404 });
    await db.query("begin");
    try {
      await db.query(`select set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.membership_id', $3, true)`, [b!.id, b!.members.owner!.userId, b!.members.owner!.membershipId]);
      await db.query("set local role app_runtime");
      const visible = await db.query(`select count(*)::int as n from workflow_tasks where tenant_id = $1`, [a!.id]);
      expect(visible.rows[0].n).toBe(0);
      const own = await db.query(`select count(*)::int as n from workflow_definitions where tenant_id = $1`, [b!.id]);
      expect(own.rows[0].n).toBeGreaterThan(0);
      await expect(db.query(`insert into workflow_policies (tenant_id, definition_code, policy_key, value) values ($1, 'LEAVE_REQUEST', 'mode', '"engine"')`, [a!.id])).rejects.toThrow();
    } finally {
      await db.query("rollback");
    }
  });
});
