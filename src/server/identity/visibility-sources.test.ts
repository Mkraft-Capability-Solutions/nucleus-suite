import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";

/**
 * Every patched activity source binds the caller's visible ids into its SQL (`= any(...)`) and keeps its explicit
 * tenant filter, so a row of an actor or employee ranked above the caller cannot come back. The database is replaced
 * by a recorder; the visibility helper by a fixed result in which MANAGER (above the caller) is not visible.
 */
const TENANT = "11111111-1111-4111-8111-111111111111";
const SELF_EMP = "22222222-2222-4222-8222-222222222222";
const REPORT_EMP = "33333333-3333-4333-8333-333333333333";
const MANAGER_EMP = "44444444-4444-4444-8444-444444444444";
const SELF_USER = "user-self";
const REPORT_USER = "user-report";
const MANAGER_USER = "user-manager";
/** Approver naming fixture: m-lead is level 1, m-skip is level 2 (both named), m-manager is level 3 (withheld). */
const APPROVERS = {
  nameableUserIds: [SELF_USER, REPORT_USER, "user-lead", "user-skip"],
  nameableMembershipIds: ["m-self", "m-report", "m-lead", "m-skip"],
  levelByMembership: { "m-lead": 1, "m-skip": 2, "m-manager": 3 },
  levelByUser: { "user-lead": 1, "user-skip": 2, [MANAGER_USER]: 3 },
};
const VISIBLE = { tenantId: TENANT, level: 2 as const, orgWide: false, employeeIds: [SELF_EMP, REPORT_EMP], userIds: [SELF_USER, REPORT_USER], seesPlatformActions: false, approvers: APPROVERS };

type Recorded = { text: string; values: unknown[] };
const recorded: Recorded[] = [];
const requested = (values: unknown[]) => (values.find((value) => typeof value === "string" && [SELF_EMP, REPORT_EMP, MANAGER_EMP].includes(value)) as string | undefined) ?? REPORT_EMP;
const respond = (text: string, values: unknown[]): unknown[] => {
  if (text.includes("from employees e where e.tenant_id") && text.includes("e.employee_code, e.first_name")) {
    return [{ id: requested(values), employee_code: "E2", first_name: "Report", last_name: "Ee", status: "active", department: "Engineering", designation: "Engineer" }];
  }
  if (text.includes("trim(coalesce(e.first_name, '') || ' ' || coalesce(e.last_name, '')) as name")) {
    return [{ id: requested(values), name: "Report Ee", legal_entity_id: null, designation: null, department: "Engineering", currency: "INR", status: "active", joining_date: "2024-01-01", timezone: "Asia/Kolkata", today: "2026-11-29" }];
  }
  if (text.includes("from memberships where tenant_id") && text.includes("user_id = any")) return [{ id: "m-self" }, { id: "m-report" }];
  if (text.includes("count(*)::int as total")) return [{ total: 0 }];
  if (text.includes("from employee_loans where tenant_id") && text.includes("and id =")) {
    return [{ id: "loan-1", employee_id: values.includes("loan-of-manager") ? MANAGER_EMP : REPORT_EMP, attributes: { status: "approved", principal_minor: 1000 } }];
  }
  if (text.includes("from workflow_tasks t")) {
    return [{ task_id: "t1", instance_id: "i1", code: "leave", process_name: "Leave", step_key: "s1", step_name: "Approve", kind: "approval", subject_type: "leave_request", subject_id: "x", context: {}, due_at: null, acting_for: "m-manager", created_at: "2026-11-29T00:00:00Z", version: 1, assignee_membership_id: "m-manager" }];
  }
  return [];
};
vi.mock("@/lib/db", () => {
  const record = (text: string, values: unknown[]) => {
    recorded.push({ text, values });
    return Promise.resolve(respond(text, values));
  };
  const sqlClient = Object.assign((strings: TemplateStringsArray, ...values: unknown[]) => record(strings.join("?"), values), {
    query: (text: string, values: unknown[] = []) => record(text, values),
    transaction: async (items: unknown[]) => Promise.all(items),
  });
  return { databaseConfigured: true, sqlClient, db: {} };
});
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: async () => null } } }));
vi.mock("@/server/identity/visibility", async () => ({
  redactActors: (await vi.importActual<typeof import("@/server/identity/visibility")>("@/server/identity/visibility")).redactActors,
  activityVisibility: async () => VISIBLE,
  assertEmployeeActivityVisible: async (_access: unknown, employeeId: string) => {
    if (!VISIBLE.employeeIds.includes(employeeId)) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
    return VISIBLE;
  },
}));

const access: Access = {
  tenantId: TENANT,
  context: {
    actorUserId: SELF_USER, membershipId: "m-self", tenantId: TENANT, employeeId: SELF_EMP, roles: ["manager"],
    permissions: ["employee.read", "employee.write", "audit.read", "attendance.read", "leave.read", "leave.approve", "payroll.read", "employee.dossier.read"],
  },
};

/** The statement that read the activity, with the visible ids bound and nothing of the manager's. */
function activityStatement(marker: string): Recorded {
  const statement = recorded.find((item) => item.text.includes(marker) && item.text.includes("= any("));
  expect(statement, `no filtered statement containing ${marker}`).toBeDefined();
  const values = JSON.stringify(statement!.values);
  expect(values.includes(MANAGER_EMP) || values.includes(MANAGER_USER)).toBe(false);
  expect(statement!.values).toContain(TENANT);
  return statement!;
}
const bound = (statement: Recorded, ids: readonly string[]) => expect(statement.values.some((value) => JSON.stringify(value) === JSON.stringify(ids))).toBe(true);

beforeEach(() => {
  recorded.length = 0;
});

describe("activity sources exclude anyone above the caller", () => {
  it("audit log list and CSV export filter actors", async () => {
    const { listAuditEvents, exportAuditCsv } = await import("@/server/access/audit-log");
    await listAuditEvents(access, { scope: "all", search: "", cursor: null, limit: 25 });
    bound(activityStatement("from audit_events a"), VISIBLE.userIds);
    recorded.length = 0;
    await exportAuditCsv(access);
    bound(activityStatement("from audit_events a"), VISIBLE.userIds);
  });

  it("employee profile timeline: the record and its audit trail", async () => {
    const { getEmployeeTimeline } = await import("@/server/organization/service");
    await getEmployeeTimeline(access, REPORT_EMP);
    bound(activityStatement("entity_type = 'employee'"), VISIBLE.userIds);
    await expect(getEmployeeTimeline(access, MANAGER_EMP)).rejects.toMatchObject({ status: 404 });
  });

  it("employment movements and career history of an employee above the caller are 404", async () => {
    const { listMovements } = await import("@/server/organization/employment-movements");
    await expect(listMovements(access, REPORT_EMP, { page: 1, pageSize: 10, order: "asc" })).resolves.toBeDefined();
    await expect(listMovements(access, MANAGER_EMP, { page: 1, pageSize: 10, order: "asc" })).rejects.toMatchObject({ status: 404 });
    expect(recorded.some((item) => item.text.includes("from employment_movement_logs") && item.values.includes(MANAGER_EMP))).toBe(false);
    const { getCareer } = await import("@/server/organization/job-history");
    await expect(getCareer(access, MANAGER_EMP)).rejects.toMatchObject({ status: 404 });
  });

  it("assignment history of the manager is 404", async () => {
    const { getAssignmentHistory } = await import("@/server/assignments/service");
    await expect(getAssignmentHistory(access, MANAGER_EMP)).rejects.toMatchObject({ status: 404 });
  });

  it("feedback panel hides entries by authors above the caller", async () => {
    const { listFeedback } = await import("@/server/performance/service");
    await listFeedback(access, REPORT_EMP);
    bound(activityStatement("from feedback_entries"), VISIBLE.employeeIds);
    await expect(listFeedback(access, MANAGER_EMP)).rejects.toMatchObject({ status: 404 });
  });

  it("career movement register", async () => {
    const { listCareerMovements } = await import("@/server/modules/career-movements/career-movements");
    await listCareerMovements(access);
    bound(activityStatement("from employee_career_movements"), VISIBLE.employeeIds);
  });

  it("attendance registers and team history (shared attendance scope)", async () => {
    const { resolveAttendanceScope } = await import("@/server/attendance/service");
    await resolveAttendanceScope(access);
    bound(activityStatement("from employees where tenant_id"), VISIBLE.employeeIds);
  });

  it("leave activity filters subjects and actors", async () => {
    const { listLeaveActivity } = await import("@/server/leave/workspace");
    await listLeaveActivity(access);
    const statement = activityStatement("entity_type = 'leave_request'");
    bound(statement, VISIBLE.employeeIds);
    bound(statement, APPROVERS.nameableUserIds);
  });

  it("letters, loans and learning enrolments", async () => {
    const { listHrLetters } = await import("@/server/letters/service");
    await listHrLetters(access, { page: 1, pageSize: 10 });
    bound(activityStatement("from hr_letters l"), VISIBLE.employeeIds);
    const { listLoans } = await import("@/server/loans/service");
    await listLoans(access, { page: 1, pageSize: 10 });
    bound(activityStatement("select id, employee_id, attributes from employee_loans"), VISIBLE.employeeIds);
    const { listEnrollments } = await import("@/server/learning/service");
    await listEnrollments(access, null);
    bound(activityStatement("from enrollments"), VISIBLE.employeeIds);
  });

  it("letters register, letter detail and a template's issues are limited to visible employees", async () => {
    const { listLettersRegister, getLetterRecord } = await import("@/server/letters/service");
    await listLettersRegister(access, "");
    bound(activityStatement("from generated_letters gl"), VISIBLE.employeeIds);
    recorded.length = 0;
    await expect(getLetterRecord(access, REPORT_EMP, "issue")).rejects.toMatchObject({ status: 404 });
    bound(activityStatement("from generated_letters gl"), VISIBLE.employeeIds);
  });

  it("loan and loan-schedule detail of an employee above the caller are 404", async () => {
    const { getLoan, getLoanSchedule } = await import("@/server/loans/service");
    await expect(getLoan(access, "loan-of-manager")).rejects.toMatchObject({ status: 404 });
    await expect(getLoanSchedule(access, "loan-of-manager")).rejects.toMatchObject({ status: 404 });
    expect(recorded.some((item) => item.text.includes("from loan_schedules"))).toBe(false);
  });

  it("vp team history binds the visible employees", async () => {
    const { getTeamHistory } = await import("@/server/vp/service");
    await getTeamHistory(access, { from: "2026-11-01", to: "2026-11-29" });
    bound(activityStatement("from employees e"), VISIBLE.employeeIds);
  });

  it("the assistant's movement history names actors within two levels and withholds higher ones", async () => {
    const { redactActors } = await vi.importActual<typeof import("@/server/identity/visibility")>("@/server/identity/visibility");
    const entry = { movement_type: "transfer", created_by_user_id: MANAGER_USER, recorded_by_user_id: REPORT_USER, approved_by: "m-manager" };
    expect(redactActors(entry, new Set(APPROVERS.nameableUserIds), new Set(APPROVERS.nameableMembershipIds))).toEqual({ movement_type: "transfer", created_by_user_id: null, recorded_by_user_id: REPORT_USER, approved_by: null });
    expect(redactActors({ approved_by: "m-skip", created_by_user_id: "user-lead" }, new Set(APPROVERS.nameableUserIds), new Set(APPROVERS.nameableMembershipIds))).toEqual({ approved_by: "m-skip", created_by_user_id: "user-lead" });
  });

  it("task inbox keeps the task but does not name a delegator more than two levels above the viewer", async () => {
    const { listMyTasks } = await import("@/server/modules/workflow/service");
    const result = await listMyTasks(access, { page: 1, pageSize: 10 });
    expect(result.items[0]).toMatchObject({ taskId: "t1", actingFor: null, actingForLevel: 3 });
  });

  it("loan, payroll and register audit trails filter actors", async () => {
    const { getLoan } = await import("@/server/loans/service");
    await getLoan(access, "loan-1").catch(() => undefined);
    const trails = recorded.filter((item) => item.text.includes("from audit_events"));
    expect(trails.length).toBeGreaterThan(0);
    for (const statement of trails) {
      expect(statement.text).toContain("pm.user_id");
      bound(statement, VISIBLE.userIds);
    }
  });

  it("approval history names approvers up to two levels above the viewer and withholds level 3", async () => {
    const { redactTasksAbove } = await import("@/server/modules/workflow/service");
    const base = { step_key: "s1", escalation_level: 0, assignment_rule: "manager", acting_for_membership_id: null };
    const tasks = await redactTasksAbove(access, [
      { ...base, id: "t1", status: "approved", assignee_membership_id: "m-lead", decided_by_membership_id: "m-lead" },
      { ...base, id: "t2", status: "approved", assignee_membership_id: "m-skip", decided_by_membership_id: "m-skip" },
      { ...base, id: "t3", status: "approved", assignee_membership_id: "m-manager", decided_by_membership_id: "m-manager" },
      { ...base, id: "t4", status: "pending", assignee_membership_id: "m-skip", decided_by_membership_id: null },
      { ...base, id: "t5", status: "pending", assignee_membership_id: "m-manager", decided_by_membership_id: null },
    ]);
    // level 1 shown, level 2 shown (decided)
    expect(tasks[0]).toMatchObject({ decided_by_membership_id: "m-lead", decided_by_level: 1 });
    expect(tasks[1]).toMatchObject({ decided_by_membership_id: "m-skip", decided_by_level: 2 });
    // level 3 hidden: the step and status stay, with the level only
    expect(tasks[2]).toMatchObject({ status: "approved", assignee_membership_id: null, decided_by_membership_id: null, decided_by_level: 3 });
    // pending approver within two levels shown; beyond two levels hidden ("Awaiting approval · level 3")
    expect(tasks[3]).toMatchObject({ status: "pending", assignee_membership_id: "m-skip", assignee_level: 2 });
    expect(tasks[4]).toMatchObject({ status: "pending", assignee_membership_id: null, assignee_level: 3 });
  });

});
