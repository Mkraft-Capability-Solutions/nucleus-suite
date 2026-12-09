import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TimesheetEntry } from "@/lib/timesheets/week";
import { decideWeekSchema, saveWeekSchema } from "@/lib/validations/timesheets";
import type { Access } from "@/server/platform/access";

const repo = vi.hoisted(() => ({
  readBookableProjects: vi.fn(), readDecisionReasons: vi.fn(), readEmployeeNames: vi.fn(), readEmployeeWeek: vi.fn(), readHistory: vi.fn(),
  readProjects: vi.fn(), readTaskSuggestions: vi.fn(), readTeamWeek: vi.fn(),
}));
const engine = vi.hoisted(() => ({ mutateOperationalRecord: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("./repository", () => repo);
vi.mock("@/server/workflows/operational-service", () => engine);
vi.mock("@/server/platform/access", async () => {
  const { HttpError } = await vi.importActual<typeof import("@/server/platform/http")>("@/server/platform/http");
  return {
    enforce: (context: { permissions: string[] }, action: string) => {
      if (!context.permissions.includes(action)) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "denied" });
    },
  };
});

const { buildTeamWeek, decideTimesheetWeek, getTimesheetWeek, operationCall, projectIssues, saveTimesheetWeek } = await import("./service");

const EMP = "11111111-1111-4111-8111-111111111111";
const REPORT = "33333333-3333-4333-8333-333333333333";
const PRJ = "22222222-2222-4222-8222-222222222222";
const WEEK = "2026-11-30";
const project = { id: PRJ, code: "PRJ-101", name: "Plant ERP rollout", client: null, startDate: "2026-01-01", endDate: "2027-03-31", status: "active" };

function accessWith(permissions: string[], employeeId: string | null = EMP): Access {
  return { tenantId: "t-1", context: { actorUserId: "u-1", membershipId: "m-1", tenantId: "t-1", employeeId, permissions, roles: [] } } as unknown as Access;
}
const entry = (over: Partial<TimesheetEntry>): TimesheetEntry => ({ id: "e-1", version: 1, status: "draft", employeeId: EMP, projectId: PRJ, workDate: WEEK, minutes: 480, task: "ERP cut-over", billing: "billable", notes: null, ...over });
const SELF = ["workforce.timesheets.self.read", "workforce.timesheets.self.write"];
const MANAGER = [...SELF, "workforce.timesheets.team.read", "workforce.timesheets.team.approve"];

beforeEach(() => {
  for (const fn of [...Object.values(repo), engine.mutateOperationalRecord]) fn.mockReset();
  repo.readBookableProjects.mockResolvedValue([project]);
  repo.readProjects.mockResolvedValue([project]);
  repo.readDecisionReasons.mockResolvedValue(new Map());
  repo.readHistory.mockResolvedValue([]);
  repo.readTaskSuggestions.mockResolvedValue({});
  repo.readEmployeeNames.mockResolvedValue([{ id: REPORT, name: "Asha Rao", employeeCode: "E-102" }]);
  engine.mutateOperationalRecord.mockResolvedValue({ id: "x", version: 2 });
});

describe("timesheet schemas", () => {
  it("require_a_monday_whole_quarter_hours_and_a_reason_to_return_or_reject", () => {
    const rows = [{ projectId: PRJ, task: "ERP cut-over", billing: "billable", minutes: [480, 0, 0, 0, 0, 0, 0] }];
    expect(saveWeekSchema.safeParse({ weekStart: WEEK, rows }).success).toBe(true);
    expect(saveWeekSchema.safeParse({ weekStart: "2026-12-01", rows }).success).toBe(false);
    expect(saveWeekSchema.safeParse({ weekStart: WEEK, rows: [{ ...rows[0], minutes: [10, 0, 0, 0, 0, 0, 0] }] }).success).toBe(false);
    expect(decideWeekSchema.safeParse({ weekStart: WEEK, employeeId: REPORT, decision: "approve" }).success).toBe(true);
    expect(decideWeekSchema.safeParse({ weekStart: WEEK, employeeId: REPORT, decision: "reject" }).success).toBe(false);
    expect(decideWeekSchema.safeParse({ weekStart: WEEK, employeeId: REPORT, decision: "return", reason: "Split by task" }).success).toBe(true);
  });
});

describe("getTimesheetWeek (RBAC)", () => {
  it("denies_a_role_without_any_timesheet_permission", async () => {
    await expect(getTimesheetWeek(accessWith([]), { weekStart: WEEK, view: "mine" })).rejects.toMatchObject({ status: 403 });
  });

  it("keeps_a_self_scoped_employee_out_of_the_team_view", async () => {
    await expect(getTimesheetWeek(accessWith(SELF), { weekStart: WEEK, view: "team" })).rejects.toMatchObject({ status: 403 });
    expect(repo.readTeamWeek).not.toHaveBeenCalled();
  });

  it("returns_the_own_week_with_viewer_rights", async () => {
    repo.readEmployeeWeek.mockResolvedValue([entry({})]);
    const week = await getTimesheetWeek(accessWith(SELF), { weekStart: WEEK, view: "mine" });
    expect(week.view).toBe("mine");
    if (week.view !== "mine") return;
    expect(week.viewer).toMatchObject({ scope: "self", canWrite: true, canApprove: false, canViewTeam: false });
    expect(week.week.totalMinutes).toBe(480);
    expect(repo.readEmployeeWeek).toHaveBeenCalledWith(expect.anything(), EMP, WEEK, "2026-12-06");
  });

  it("returns_an_empty_week_for_an_account_without_an_employee_record", async () => {
    const week = await getTimesheetWeek(accessWith(["workforce.timesheets.read"], null), { weekStart: WEEK, view: "mine" });
    expect(week.view === "mine" && week.week.rows).toEqual([]);
    expect(repo.readEmployeeWeek).not.toHaveBeenCalled();
  });

  it("gives_a_manager_the_team_week_of_direct_reports", async () => {
    repo.readTeamWeek.mockResolvedValue([entry({ employeeId: REPORT, status: "submitted" })]);
    const week = await getTimesheetWeek(accessWith(MANAGER), { weekStart: WEEK, view: "team" });
    expect(repo.readTeamWeek).toHaveBeenCalledWith(expect.anything(), "team", WEEK, "2026-12-06");
    expect(week.view === "team" && week.members).toEqual([expect.objectContaining({ employeeId: REPORT, name: "Asha Rao", status: "submitted", totalMinutes: 480 })]);
  });
});

describe("buildTeamWeek", () => {
  it("filters_by_week_status_and_counts_partly_approved_weeks_as_submitted", () => {
    const viewer = { employeeId: EMP, scope: "team" as const, canWrite: true, canApprove: true, canViewTeam: true };
    const entries = [entry({ employeeId: REPORT, status: "submitted" }), entry({ id: "e-2", employeeId: REPORT, workDate: "2026-12-01", status: "approved" }), entry({ id: "e-3", employeeId: EMP, status: "approved" })];
    const week = buildTeamWeek(viewer, "team", WEEK, entries, "submitted", [{ id: REPORT, name: "Asha Rao", employeeCode: null }], [project]);
    expect(week.members.map((member) => [member.employeeId, member.status])).toEqual([[REPORT, "partial"]]);
  });
});

describe("saveTimesheetWeek", () => {
  const rows = [{ projectId: PRJ, task: "ERP cut-over", billing: "billable" as const, minutes: [480, 0, 0, 0, 0, 0, 0] }];

  it("requires_an_employee_record_and_the_write_scope", async () => {
    await expect(saveTimesheetWeek(accessWith(["workforce.timesheets.self.read"]), { weekStart: WEEK, rows, submit: false }, "k")).rejects.toMatchObject({ status: 403 });
    await expect(saveTimesheetWeek(accessWith(["workforce.timesheets.write"], null), { weekStart: WEEK, rows, submit: false }, "k")).rejects.toMatchObject({ code: "EMPLOYEE_LINK_REQUIRED" });
  });

  it("creates_then_submits_through_the_workflow_engine_with_derived_idempotency_keys", async () => {
    repo.readEmployeeWeek.mockResolvedValueOnce([]).mockResolvedValueOnce([entry({ id: "new", version: 1 })]).mockResolvedValue([entry({ id: "new", version: 2, status: "submitted" })]);
    const week = await saveTimesheetWeek(accessWith(SELF), { weekStart: WEEK, rows, submit: true }, "root");
    const calls = engine.mutateOperationalRecord.mock.calls.map(([, resource, args]) => [resource, args.action, args.key]);
    expect(calls[0]).toEqual(["timesheets", "create", expect.stringMatching(/^root:create:/)]);
    expect(calls[1]).toEqual(["timesheets", "submit", "root:submit:new:1"]);
    expect(week.week.status).toBe("submitted");
  });

  it("refuses_to_change_submitted_hours", async () => {
    repo.readEmployeeWeek.mockResolvedValue([entry({ status: "submitted", minutes: 240 })]);
    await expect(saveTimesheetWeek(accessWith(SELF), { weekStart: WEEK, rows, submit: false }, "root")).rejects.toMatchObject({ status: 409, code: "TIMESHEET_LOCKED" });
    expect(engine.mutateOperationalRecord).not.toHaveBeenCalled();
  });

  it("refuses_time_on_a_closed_project", async () => {
    repo.readProjects.mockResolvedValue([{ ...project, status: "closed" }]);
    await expect(saveTimesheetWeek(accessWith(SELF), { weekStart: WEEK, rows, submit: false }, "root")).rejects.toMatchObject({ code: "PROJECT_NOT_BOOKABLE" });
  });
});

describe("decideTimesheetWeek", () => {
  it("needs_the_approve_scope", async () => {
    await expect(decideTimesheetWeek(accessWith(SELF), { weekStart: WEEK, employeeId: REPORT, decision: "approve" }, "k")).rejects.toMatchObject({ status: 403 });
  });

  it("never_lets_an_approver_decide_their_own_week", async () => {
    await expect(decideTimesheetWeek(accessWith(MANAGER), { weekStart: WEEK, employeeId: EMP, decision: "approve" }, "k")).rejects.toMatchObject({ code: "SEPARATION_OF_DUTIES" });
  });

  it("decides_every_submitted_entry_of_the_week_with_the_reason", async () => {
    repo.readTeamWeek.mockResolvedValue([
      entry({ id: "s1", employeeId: REPORT, status: "submitted", version: 2 }),
      entry({ id: "s2", employeeId: REPORT, workDate: "2026-12-01", status: "submitted", version: 4 }),
      entry({ id: "a1", employeeId: REPORT, workDate: "2026-12-02", status: "approved" }),
    ]);
    const result = await decideTimesheetWeek(accessWith(MANAGER), { weekStart: WEEK, employeeId: REPORT, decision: "return", reason: "Split by task" }, "root");
    expect(engine.mutateOperationalRecord.mock.calls.map(([, , args]) => [args.id, args.action, args.input, args.key])).toEqual([
      ["s1", "return", { reason: "Split by task" }, "root:return:s1:2"],
      ["s2", "return", { reason: "Split by task" }, "root:return:s2:4"],
    ]);
    expect(result).toMatchObject({ decided: 2, status: "returned" });
  });

  it("reports_a_week_without_submitted_hours", async () => {
    repo.readTeamWeek.mockResolvedValue([entry({ employeeId: REPORT, status: "approved" })]);
    await expect(decideTimesheetWeek(accessWith(MANAGER), { weekStart: WEEK, employeeId: REPORT, decision: "approve" }, "k")).rejects.toMatchObject({ code: "NOTHING_TO_DECIDE" });
    repo.readTeamWeek.mockResolvedValue([]);
    await expect(decideTimesheetWeek(accessWith(MANAGER), { weekStart: WEEK, employeeId: REPORT, decision: "approve" }, "k")).rejects.toMatchObject({ status: 404 });
  });
});

describe("operationCall and projectIssues", () => {
  it("derives_stable_keys_per_change", () => {
    const data = { employeeId: EMP, projectId: PRJ, workDate: WEEK, minutes: 60, task: "t", billing: "billable" as const };
    expect(operationCall({ kind: "create", data }, "r", "why").key).toBe(operationCall({ kind: "create", data }, "r", "why").key);
    expect(operationCall({ kind: "cancel", id: "c", version: 3 }, "r", "why")).toEqual({ id: "c", action: "cancel", version: 3, input: { reason: "why" }, key: "r:cancel:c:3" });
  });

  it("reports_days_outside_the_project_window", () => {
    const issues = projectIssues([{ projectId: PRJ, task: "t", billing: "billable", minutes: [60, 0, 0, 0, 0, 0, 0] }], ["2025-12-29", "", "", "", "", "", ""], [project]);
    expect(issues).toEqual([{ field: "rows.0.minutes", issue: expect.stringContaining("2025-12-29") }]);
  });
});
