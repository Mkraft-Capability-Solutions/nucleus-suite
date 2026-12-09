import { describe, expect, it } from "vitest";
import { buildWeekGrid, mondayOf, planWeekSave, weekDates, weekIssues, weekStatus, type TimesheetEntry } from "./week";

const EMP = "11111111-1111-4111-8111-111111111111";
const PRJ = "22222222-2222-4222-8222-222222222222";
const WEEK = "2026-11-30";

const entry = (over: Partial<TimesheetEntry>): TimesheetEntry => ({
  id: "e-1", version: 1, status: "draft", employeeId: EMP, projectId: PRJ, workDate: WEEK, minutes: 60, task: "Line balancing study", billing: "billable", notes: null, ...over,
});
const row = (minutes: number[], over: Partial<{ projectId: string; task: string; billing: "billable" | "non_billable" }> = {}) => ({ projectId: PRJ, task: "Line balancing study", billing: "billable" as const, minutes, ...over });

describe("week dates", () => {
  it("finds_the_monday_of_any_day_including_sunday", () => {
    expect(mondayOf("2026-12-06")).toBe(WEEK);
    expect(mondayOf("2026-12-02")).toBe(WEEK);
    expect(mondayOf(WEEK)).toBe(WEEK);
    expect(weekDates(WEEK)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
  });

  it("rejects_non_calendar_dates", () => {
    expect(() => mondayOf("2026-02-30")).toThrow(RangeError);
  });
});

describe("weekStatus", () => {
  it("derives_one_status_for_the_week", () => {
    expect(weekStatus([])).toBe("empty");
    expect(weekStatus(["cancelled"])).toBe("empty");
    expect(weekStatus(["approved", "approved"])).toBe("approved");
    expect(weekStatus(["submitted", "approved"])).toBe("partial");
    expect(weekStatus(["submitted", "draft"])).toBe("draft");
    expect(weekStatus(["approved", "returned"])).toBe("returned");
    expect(weekStatus(["rejected", "cancelled"])).toBe("rejected");
  });
});

describe("buildWeekGrid", () => {
  it("groups_days_into_rows_and_ignores_rejected_and_cancelled_time", () => {
    const grid = buildWeekGrid([
      entry({ id: "a", minutes: 480 }),
      entry({ id: "b", workDate: "2026-12-01", minutes: 240, status: "submitted" }),
      entry({ id: "c", workDate: "2026-12-01", minutes: 120, billing: "non_billable", task: "Training" }),
      entry({ id: "d", workDate: "2026-12-02", minutes: 300, status: "rejected" }),
      entry({ id: "e", workDate: "2026-12-09", minutes: 60 }),
    ], WEEK);
    expect(grid.rows).toHaveLength(2);
    const main = grid.rows.find((item) => item.task === "Line balancing study");
    expect(main?.minutes).toEqual([480, 240, 0, 0, 0, 0, 0]);
    expect(main?.locked).toBe(true);
    expect(grid.dayTotals).toEqual([480, 360, 0, 0, 0, 0, 0]);
    expect(grid.totalMinutes).toBe(840);
    expect(grid.billableMinutes).toBe(720);
    expect(grid.daysLogged).toBe(2);
    expect(grid.status).toBe("draft");
  });
});

describe("weekIssues", () => {
  it("accepts_a_valid_grid", () => {
    expect(weekIssues([row([480, 480, 0, 0, 0, 0, 0])])).toEqual([]);
  });

  it("flags_quarter_hour_violations_daily_overflow_duplicates_and_missing_fields", () => {
    const issues = weekIssues([
      row([10, 0, 0, 0, 0, 0, 0]),
      row([0, 900, 0, 0, 0, 0, 0], { task: "Other" }),
      row([0, 600, 0, 0, 0, 0, 0], { task: "Third" }),
      row([60, 0, 0, 0, 0, 0, 0], { task: "Other" }),
      row([60, 0, 0, 0, 0, 0, 0], { projectId: "", task: "" }),
    ]);
    const codes = issues.map((issue) => issue.code);
    expect(codes).toContain("invalid_minutes");
    expect(codes).toContain("day_over_limit");
    expect(codes).toContain("duplicate_row");
    expect(codes).toContain("project_required");
    expect(codes).toContain("task_required");
  });
});

describe("planWeekSave", () => {
  const plan = (existing: TimesheetEntry[], rows: ReturnType<typeof row>[], notes: string | null = null) => planWeekSave({ existing, rows, weekStart: WEEK, employeeId: EMP, notes });

  it("creates_records_for_new_cells", () => {
    const result = plan([], [row([480, 0, 0, 0, 0, 0, 240])]);
    expect(result.lockedChanges).toEqual([]);
    expect(result.operations.map((operation) => operation.kind)).toEqual(["create", "create"]);
    expect(result.operations[1]).toMatchObject({ kind: "create", data: { workDate: "2026-12-06", minutes: 240, employeeId: EMP, projectId: PRJ } });
  });

  it("edits_changed_cells_cancels_cleared_and_duplicate_cells_and_leaves_unchanged_ones", () => {
    const result = plan([
      entry({ id: "same", minutes: 480 }),
      entry({ id: "changed", workDate: "2026-12-01", minutes: 240, version: 3 }),
      entry({ id: "dup", workDate: "2026-12-01", minutes: 60, version: 2 }),
      entry({ id: "cleared", workDate: "2026-12-02", minutes: 120 }),
      entry({ id: "removed-row", task: "Old task", minutes: 60 }),
    ], [row([480, 300, 0, 0, 0, 0, 0])]);
    expect(result.lockedChanges).toEqual([]);
    expect(result.operations).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "edit", id: "changed", version: 3 }),
      { kind: "cancel", id: "dup", version: 2 },
      { kind: "cancel", id: "cleared", version: 1 },
      { kind: "cancel", id: "removed-row", version: 1 },
    ]));
    expect(result.operations.some((operation) => "id" in operation && operation.id === "same")).toBe(false);
  });

  it("refuses_to_change_or_drop_submitted_or_approved_cells", () => {
    expect(plan([entry({ id: "s", status: "submitted", minutes: 480 })], [row([240, 0, 0, 0, 0, 0, 0])]).lockedChanges).toHaveLength(1);
    expect(plan([entry({ id: "a", status: "approved", minutes: 480 })], []).lockedChanges).toHaveLength(1);
    expect(plan([entry({ id: "a", status: "approved", minutes: 480 })], [row([480, 0, 0, 0, 0, 0, 0])])).toEqual({ operations: [], lockedChanges: [] });
  });

  it("books_new_time_over_rejected_entries", () => {
    const result = plan([entry({ id: "r", status: "rejected", minutes: 480 })], [row([420, 0, 0, 0, 0, 0, 0])]);
    expect(result.operations).toEqual([expect.objectContaining({ kind: "create" })]);
  });

  it("edits_a_draft_when_only_the_notes_change", () => {
    const result = plan([entry({ id: "n", minutes: 480 })], [row([480, 0, 0, 0, 0, 0, 0])], "Client sign-off pending.");
    expect(result.operations).toEqual([expect.objectContaining({ kind: "edit", id: "n", data: expect.objectContaining({ notes: "Client sign-off pending." }) })]);
  });
});
