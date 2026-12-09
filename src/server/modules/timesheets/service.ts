import "server-only";

import { createHash } from "node:crypto";
import {
  addDays, buildWeekGrid, EDITABLE_STATUSES, HISTORY_WEEKS, planWeekSave, TIMESHEET_PERMISSION, weekDates, weekIssues, weekStatus,
  type EntryStatus, type PlannedOperation, type TimesheetEntry,
} from "@/lib/timesheets/week";
import type { DecisionResult, MyWeek, ProjectOption, TeamMemberWeek, TeamWeek, TimesheetViewer } from "@/lib/timesheets/api-types";
import type { DecideWeek, SaveWeek, WeekQuery } from "@/lib/validations/timesheets";
import type { Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { operationalScope } from "@/server/workflows/operational-access";
import { mutateOperationalRecord } from "@/server/workflows/operational-service";
import {
  readBookableProjects, readDecisionReasons, readEmployeeNames, readEmployeeWeek, readHistory, readProjects,
  readTaskSuggestions, readTeamWeek, type EmployeeName, type Scope,
} from "./repository";

/**
 * Weekly timesheets (menu: Time → Time tracking → Timesheets, item `ops_timesheets`).
 *
 * RBAC: `workforce.timesheets` with the operational scopes — `.self.*` for one's own week, `.team.read` /
 * `.team.approve` for direct reports, the unscoped keys for the whole organisation (src/server/workflows/
 * operational-access.ts). Each day of a grid row is one `timesheets` record; every record change runs through the
 * operational workflow engine, which keeps the 24-hour daily cap, the active-project and project-date checks, the
 * approver ≠ requester rule, history (`hrms_operation_events`) and audit (`audit_events`) in one transaction per record.
 *
 * Idempotency: the request's Idempotency-Key is the root of one derived key per record change (root + a digest of
 * the change), so a retried save or decision replays the changes already made and completes the rest.
 */

function viewerOf(access: Access, scope: Scope): TimesheetViewer {
  const has = (key: string) => access.context.permissions.includes(key);
  const p = TIMESHEET_PERMISSION;
  return {
    employeeId: access.context.employeeId ?? null,
    scope,
    canWrite: has(`${p}.write`) || has(`${p}.self.write`),
    canApprove: has(`${p}.approve`) || has(`${p}.team.approve`),
    canViewTeam: has(`${p}.read`) || has(`${p}.team.read`),
  };
}

function weekEnd(weekStart: string): string {
  return weekDates(weekStart)[6] ?? weekStart;
}

export async function getTimesheetWeek(access: Access, query: WeekQuery): Promise<MyWeek | TeamWeek> {
  const scope = operationalScope(access, TIMESHEET_PERMISSION, "read");
  const viewer = viewerOf(access, scope);
  const from = query.weekStart;
  const to = weekEnd(from);
  if (query.view === "team") {
    if (scope === "self") throw new HttpError({ status: 403, code: "FORBIDDEN", message: "Your role can see only your own timesheets." });
    const entries = await readTeamWeek(access, scope, from, to);
    const [names, projects] = await Promise.all([
      readEmployeeNames(access, entries.map((entry) => entry.employeeId)),
      readProjects(access, entries.map((entry) => entry.projectId)),
    ]);
    return buildTeamWeek(viewer, scope, from, entries, query.status, names, projects);
  }
  const employeeId = access.context.employeeId ?? null;
  const projects = await readBookableProjects(access, from, to);
  if (!employeeId) {
    return { view: "mine", viewer, week: { ...buildWeekGrid([], from), reasons: [] }, projects, taskSuggestions: {}, history: [] };
  }
  const entries = await readEmployeeWeek(access, employeeId, from, to);
  const decided = entries.filter((entry) => entry.status === "returned" || entry.status === "rejected").map((entry) => entry.id);
  const [reasons, history, extraProjects] = await Promise.all([
    readDecisionReasons(access, decided),
    readHistory(access, employeeId, HISTORY_WEEKS),
    readProjects(access, entries.map((entry) => entry.projectId).filter((id) => !projects.some((project) => project.id === id))),
  ]);
  const allProjects = [...projects, ...extraProjects.map(({ status: _status, ...project }) => project)];
  return {
    view: "mine",
    viewer,
    week: { ...buildWeekGrid(entries, from), reasons: [...new Set(reasons.values())] },
    projects: allProjects,
    taskSuggestions: await readTaskSuggestions(access, allProjects.map((project) => project.id)),
    history,
  };
}

/** Pure (unit-tested): the team view, one row per employee, optionally narrowed to one week status. */
export function buildTeamWeek(
  viewer: TimesheetViewer, scope: Scope, weekStart: string, entries: readonly TimesheetEntry[], status: WeekQuery["status"],
  names: readonly EmployeeName[], projects: ReadonlyArray<ProjectOption & { status?: string }>,
): TeamWeek {
  const byEmployee = new Map<string, TimesheetEntry[]>();
  for (const entry of entries) byEmployee.set(entry.employeeId, [...(byEmployee.get(entry.employeeId) ?? []), entry]);
  const nameOf = new Map(names.map((name) => [name.id, name]));
  const members = [...byEmployee.entries()].map(([employeeId, own]): TeamMemberWeek => {
    const grid = buildWeekGrid(own, weekStart);
    const name = nameOf.get(employeeId);
    return { employeeId, name: name?.name ?? employeeId, employeeCode: name?.employeeCode ?? null, totalMinutes: grid.totalMinutes, billableMinutes: grid.billableMinutes, daysLogged: grid.daysLogged, status: grid.status, rows: grid.rows, dayTotals: grid.dayTotals };
  })
    .filter((member) => !status || member.status === status || (status === "submitted" && member.status === "partial"))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { view: "team", viewer, weekStart, dates: weekDates(weekStart), scope, members, projects: projects.map(({ status: _status, ...project }) => project) };
}

const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 32);

/** Pure (unit-tested): the engine call for one planned change. */
export function operationCall(operation: PlannedOperation, rootKey: string, reason: string) {
  switch (operation.kind) {
    case "create": return { action: "create", input: operation.data, key: `${rootKey}:create:${digest(operation.data)}` } as const;
    case "edit": return { id: operation.id, action: "edit", version: operation.version, input: operation.data, key: `${rootKey}:edit:${operation.id}:${operation.version}:${digest(operation.data)}` } as const;
    case "cancel": return { id: operation.id, action: "cancel", version: operation.version, input: { reason }, key: `${rootKey}:cancel:${operation.id}:${operation.version}` } as const;
    default: {
      const unreachable: never = operation;
      return unreachable;
    }
  }
}

/** Pure (unit-tested): project problems in a grid — unknown, not active, or not running on a day with time. */
export function projectIssues(rows: SaveWeek["rows"], dates: readonly string[], projects: ReadonlyArray<ProjectOption & { status: string }>) {
  const byId = new Map(projects.map((project) => [project.id, project]));
  const issues: Array<{ field: string; issue: string }> = [];
  rows.forEach((row, index) => {
    const project = byId.get(row.projectId);
    if (!project) { issues.push({ field: `rows.${index}.projectId`, issue: "This project does not exist." }); return; }
    if (project.status !== "active" && row.minutes.some((value) => value > 0)) { issues.push({ field: `rows.${index}.projectId`, issue: "This project is not active, so time cannot be booked to it." }); return; }
    const outside = dates.filter((date, day) => (row.minutes[day] ?? 0) > 0 && ((project.startDate && date < project.startDate) || (project.endDate && date > project.endDate)));
    if (outside.length > 0) issues.push({ field: `rows.${index}.minutes`, issue: `The project does not run on ${outside.join(", ")}.` });
  });
  return issues;
}

const CHANGE_REASON = "Weekly timesheet updated";
const SUBMIT_REASON = "Weekly timesheet submitted";

export async function saveTimesheetWeek(access: Access, input: SaveWeek, rootKey: string): Promise<MyWeek> {
  operationalScope(access, TIMESHEET_PERMISSION, "write");
  const employeeId = access.context.employeeId ?? null;
  if (!employeeId) throw new HttpError({ status: 422, code: "EMPLOYEE_LINK_REQUIRED", message: "Your account is not linked to an employee record, so there is no timesheet to fill." });
  const issues = weekIssues(input.rows);
  if (issues.length > 0) {
    throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "Check the highlighted hours.", details: issues.map((issue) => ({ field: "row" in issue ? `rows.${issue.row}` : "day" in issue ? `days.${issue.day}` : "rows", issue: issue.code, messageKey: issue.code })) });
  }
  const dates = weekDates(input.weekStart);
  // One day of tolerance: the server clock is UTC and the employee's local day may already have started.
  const latestBookable = addDays(new Date().toISOString().slice(0, 10), 1);
  if (input.rows.some((row) => row.minutes.some((value, day) => value > 0 && (dates[day] ?? "") > latestBookable))) {
    throw new HttpError({ status: 422, code: "FUTURE_TIME", message: "Time cannot be booked for days that have not happened yet.", details: [{ field: "rows", issue: "future" }] });
  }
  const projectProblems = projectIssues(input.rows, dates, await readProjects(access, input.rows.map((row) => row.projectId)));
  if (projectProblems.length > 0) throw new HttpError({ status: 422, code: "PROJECT_NOT_BOOKABLE", message: "One or more rows are booked to a project that is not open on those days.", details: projectProblems });

  const existing = await readEmployeeWeek(access, employeeId, input.weekStart, weekEnd(input.weekStart));
  const plan = planWeekSave({ existing, rows: input.rows, weekStart: input.weekStart, employeeId, notes: input.notes ?? null });
  if (plan.lockedChanges.length > 0) {
    throw new HttpError({ status: 409, code: "TIMESHEET_LOCKED", message: "Submitted or approved hours cannot be changed. Ask your approver to return the week first.", details: plan.lockedChanges.map((change) => ({ field: "rows", issue: `${change.workDate}` })) });
  }
  for (const operation of plan.operations) {
    await mutateOperationalRecord(access, "timesheets", operationCall(operation, rootKey, CHANGE_REASON));
  }
  if (input.submit) {
    const fresh = await readEmployeeWeek(access, employeeId, input.weekStart, weekEnd(input.weekStart));
    const pending = fresh.filter((entry) => EDITABLE_STATUSES.includes(entry.status));
    const live = fresh.filter((entry) => entry.status !== "cancelled" && entry.status !== "rejected");
    if (live.length === 0) throw new HttpError({ status: 422, code: "NOTHING_TO_SUBMIT", message: "Book at least one hour before you submit the week." });
    for (const entry of pending) {
      await mutateOperationalRecord(access, "timesheets", { id: entry.id, action: "submit", version: entry.version, input: { reason: SUBMIT_REASON }, key: `${rootKey}:submit:${entry.id}:${entry.version}` });
    }
  }
  const week = await getTimesheetWeek(access, { weekStart: input.weekStart, view: "mine" });
  if (week.view !== "mine") throw new HttpError({ status: 500, code: "INTERNAL_ERROR", message: "Unexpected week view." });
  return week;
}

const DECISION_REASON: Record<DecideWeek["decision"], string> = { approve: "Weekly timesheet approved", return: "Weekly timesheet returned", reject: "Weekly timesheet rejected" };

export async function decideTimesheetWeek(access: Access, input: DecideWeek, rootKey: string): Promise<DecisionResult> {
  const scope = operationalScope(access, TIMESHEET_PERMISSION, "approve");
  if (input.employeeId === access.context.employeeId) {
    throw new HttpError({ status: 409, code: "SEPARATION_OF_DUTIES", message: "This timesheet is yours, so you cannot decide it. A different approver is required." });
  }
  const entries = await readTeamWeek(access, scope, input.weekStart, weekEnd(input.weekStart));
  const own = entries.filter((entry) => entry.employeeId === input.employeeId);
  const submitted = own.filter((entry) => entry.status === "submitted");
  if (submitted.length === 0) {
    throw new HttpError({ status: own.length === 0 ? 404 : 409, code: own.length === 0 ? "NOT_FOUND" : "NOTHING_TO_DECIDE", message: own.length === 0 ? "No timesheet was found for this employee and week." : "This week has no submitted hours waiting for a decision." });
  }
  const reason = input.reason?.trim() ? input.reason.trim() : DECISION_REASON[input.decision];
  for (const entry of submitted) {
    await mutateOperationalRecord(access, "timesheets", { id: entry.id, action: input.decision, version: entry.version, input: { reason }, key: `${rootKey}:${input.decision}:${entry.id}:${entry.version}` });
  }
  const statuses: EntryStatus[] = own.map((entry) => (entry.status === "submitted" ? DECISION_STATUS[input.decision] : entry.status));
  return { employeeId: input.employeeId, weekStart: input.weekStart, decision: input.decision, decided: submitted.length, status: weekStatus(statuses) };
}

const DECISION_STATUS: Record<DecideWeek["decision"], EntryStatus> = { approve: "approved", return: "returned", reject: "rejected" };
