/**
 * Weekly timesheet model shared by the timesheet screen and the timesheets module (src/server/modules/timesheets).
 *
 * A week is seven ISO dates starting on Monday. Time is stored per day as `timesheets` operational records
 * (src/lib/operational-catalog.ts: employee, project, workDate, minutes, task, billing, notes); the screen edits the
 * week as a grid of rows (project + task + billing) by days. Everything here is pure so the browser preview and the
 * server decision run the same rules.
 */

export const WEEK_DAYS = 7;
export const DAY_MINUTES = 1440;
/** Hours are booked in quarter hours. */
export const MINUTE_STEP = 15;
export const MAX_WEEK_ROWS = 30;
export const HISTORY_WEEKS = 12;
export const TIMESHEET_PERMISSION = "workforce.timesheets";

export const BILLING_TYPES = ["billable", "non_billable"] as const;
export type BillingType = (typeof BILLING_TYPES)[number];

export const ENTRY_STATUSES = ["draft", "submitted", "approved", "returned", "rejected", "cancelled"] as const;
export type EntryStatus = (typeof ENTRY_STATUSES)[number];
/** Entries the employee can still change. */
export const EDITABLE_STATUSES: readonly EntryStatus[] = ["draft", "returned"];
/** Entries waiting for, or past, a decision: the employee cannot change them. */
export const LOCKED_STATUSES: readonly EntryStatus[] = ["submitted", "approved"];

export const WEEK_STATUSES = ["empty", "draft", "returned", "submitted", "partial", "approved", "rejected"] as const;
export type WeekStatus = (typeof WEEK_STATUSES)[number];

export const DECISIONS = ["approve", "return", "reject"] as const;
export type Decision = (typeof DECISIONS)[number];

export type TimesheetEntry = {
  id: string;
  version: number;
  status: EntryStatus;
  employeeId: string;
  projectId: string;
  workDate: string;
  minutes: number;
  task: string;
  billing: BillingType;
  notes: string | null;
};

export type WeekRowInput = { projectId: string; task: string; billing: BillingType; minutes: number[] };

export type GridRow = {
  key: string;
  projectId: string;
  task: string;
  billing: BillingType;
  minutes: number[];
  totalMinutes: number;
  /** True when any cell holds submitted or approved time. */
  locked: boolean;
  statuses: EntryStatus[];
};

export type WeekGrid = {
  weekStart: string;
  dates: string[];
  rows: GridRow[];
  dayTotals: number[];
  totalMinutes: number;
  billableMinutes: number;
  daysLogged: number;
  status: WeekStatus;
  notes: string | null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function parseIso(iso: string): Date {
  if (!ISO_DATE.test(iso)) throw new RangeError(`Not an ISO date: ${iso}`);
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== iso) throw new RangeError(`Not a calendar date: ${iso}`);
  return date;
}

export function isIsoDate(value: string): boolean {
  try {
    parseIso(value);
    return true;
  } catch {
    return false;
  }
}

export function addDays(iso: string, days: number): string {
  const date = parseIso(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** The Monday of the ISO week that contains `iso`. */
export function mondayOf(iso: string): string {
  const day = parseIso(iso).getUTCDay();
  return addDays(iso, day === 0 ? -6 : 1 - day);
}

export function isMonday(iso: string): boolean {
  return isIsoDate(iso) && mondayOf(iso) === iso;
}

export function weekDates(weekStart: string): string[] {
  return Array.from({ length: WEEK_DAYS }, (_, index) => addDays(weekStart, index));
}

export function rowKey(projectId: string, task: string, billing: BillingType): string {
  return `${projectId}|${task.trim().toLowerCase()}|${billing}`;
}

const ACTIVE = (status: EntryStatus) => status !== "cancelled" && status !== "rejected";

/** One status for the week, from the statuses of its non-cancelled entries. */
export function weekStatus(statuses: readonly EntryStatus[]): WeekStatus {
  const live = statuses.filter((status) => status !== "cancelled");
  if (live.length === 0) return "empty";
  const active = live.filter(ACTIVE);
  if (active.length === 0) return "rejected";
  if (active.includes("returned")) return "returned";
  if (active.includes("draft")) return "draft";
  if (active.every((status) => status === "approved")) return "approved";
  if (active.every((status) => status === "submitted")) return "submitted";
  return "partial";
}

/** The week as a grid. Rejected and cancelled entries carry no time; they only shape the week status. */
export function buildWeekGrid(entries: readonly TimesheetEntry[], weekStart: string): WeekGrid {
  const dates = weekDates(weekStart);
  const rows = new Map<string, GridRow>();
  const dayTotals = Array<number>(WEEK_DAYS).fill(0);
  let billableMinutes = 0;
  let notes: string | null = null;
  for (const entry of entries) {
    const day = dates.indexOf(entry.workDate);
    if (day < 0 || !ACTIVE(entry.status)) continue;
    const key = rowKey(entry.projectId, entry.task, entry.billing);
    const row = rows.get(key) ?? { key, projectId: entry.projectId, task: entry.task.trim(), billing: entry.billing, minutes: Array<number>(WEEK_DAYS).fill(0), totalMinutes: 0, locked: false, statuses: [] };
    row.minutes[day] = (row.minutes[day] ?? 0) + entry.minutes;
    row.totalMinutes += entry.minutes;
    if (LOCKED_STATUSES.includes(entry.status)) row.locked = true;
    if (!row.statuses.includes(entry.status)) row.statuses.push(entry.status);
    rows.set(key, row);
    dayTotals[day] = (dayTotals[day] ?? 0) + entry.minutes;
    if (entry.billing === "billable") billableMinutes += entry.minutes;
    if (!notes && entry.notes) notes = entry.notes;
  }
  const inWeek = entries.filter((entry) => dates.includes(entry.workDate));
  return {
    weekStart,
    dates,
    rows: [...rows.values()].sort((a, b) => a.projectId.localeCompare(b.projectId) || a.task.localeCompare(b.task) || a.billing.localeCompare(b.billing)),
    dayTotals,
    totalMinutes: dayTotals.reduce((sum, value) => sum + value, 0),
    billableMinutes,
    daysLogged: dayTotals.filter((value) => value > 0).length,
    status: weekStatus(inWeek.map((entry) => entry.status)),
    notes,
  };
}

export type WeekIssue =
  | { code: "invalid_minutes"; row: number; day: number }
  | { code: "day_over_limit"; day: number }
  | { code: "project_required"; row: number }
  | { code: "task_required"; row: number }
  | { code: "duplicate_row"; row: number }
  | { code: "too_many_rows" };

/** Grid checks shared by the screen (inline errors) and the server (400 details). */
export function weekIssues(rows: readonly WeekRowInput[]): WeekIssue[] {
  const issues: WeekIssue[] = [];
  if (rows.length > MAX_WEEK_ROWS) issues.push({ code: "too_many_rows" });
  const seen = new Set<string>();
  const dayTotals = Array<number>(WEEK_DAYS).fill(0);
  rows.forEach((row, index) => {
    const hasTime = row.minutes.some((value) => value > 0);
    row.minutes.forEach((value, day) => {
      if (!Number.isInteger(value) || value < 0 || value > DAY_MINUTES || value % MINUTE_STEP !== 0) issues.push({ code: "invalid_minutes", row: index, day });
      else dayTotals[day] = (dayTotals[day] ?? 0) + value;
    });
    if (row.minutes.length !== WEEK_DAYS) issues.push({ code: "invalid_minutes", row: index, day: Math.min(row.minutes.length, WEEK_DAYS - 1) });
    if (hasTime && !row.projectId) issues.push({ code: "project_required", row: index });
    if (hasTime && row.task.trim().length === 0) issues.push({ code: "task_required", row: index });
    if (row.projectId && row.task.trim()) {
      const key = rowKey(row.projectId, row.task, row.billing);
      if (seen.has(key)) issues.push({ code: "duplicate_row", row: index });
      seen.add(key);
    }
  });
  dayTotals.forEach((total, day) => {
    if (total > DAY_MINUTES) issues.push({ code: "day_over_limit", day });
  });
  return issues;
}

export type EntryData = {
  employeeId: string;
  projectId: string;
  workDate: string;
  minutes: number;
  task: string;
  billing: BillingType;
  notes?: string;
};

export type PlannedOperation =
  | { kind: "create"; data: EntryData }
  | { kind: "edit"; id: string; version: number; data: EntryData }
  | { kind: "cancel"; id: string; version: number };

export type WeekPlan = { operations: PlannedOperation[]; lockedChanges: Array<{ key: string; workDate: string }> };

/**
 * The record changes that turn the stored week into the submitted grid. Locked (submitted / approved) cells are
 * never touched: a grid that would change one is reported in `lockedChanges` and the save is refused. Editable cells
 * keep one record: the first is edited when its minutes or notes differ, any extra one is cancelled, and a cell set to
 * zero cancels its records.
 */
export function planWeekSave(args: {
  existing: readonly TimesheetEntry[];
  rows: readonly WeekRowInput[];
  weekStart: string;
  employeeId: string;
  notes: string | null;
}): WeekPlan {
  const dates = weekDates(args.weekStart);
  const cells = new Map<string, TimesheetEntry[]>();
  for (const entry of args.existing) {
    if (!ACTIVE(entry.status) || !dates.includes(entry.workDate)) continue;
    const key = `${rowKey(entry.projectId, entry.task, entry.billing)}@${entry.workDate}`;
    cells.set(key, [...(cells.get(key) ?? []), entry]);
  }
  const operations: PlannedOperation[] = [];
  const lockedChanges: WeekPlan["lockedChanges"] = [];
  const visited = new Set<string>();
  const notes = args.notes?.trim() ? args.notes.trim() : undefined;
  for (const row of args.rows) {
    if (!row.projectId || !row.task.trim()) continue;
    const key = rowKey(row.projectId, row.task, row.billing);
    dates.forEach((workDate, day) => {
      const cellKey = `${key}@${workDate}`;
      visited.add(cellKey);
      const desired = row.minutes[day] ?? 0;
      const stored = cells.get(cellKey) ?? [];
      const locked = stored.filter((entry) => LOCKED_STATUSES.includes(entry.status));
      const editable = stored.filter((entry) => EDITABLE_STATUSES.includes(entry.status));
      const storedMinutes = stored.reduce((sum, entry) => sum + entry.minutes, 0);
      if (locked.length > 0) {
        if (desired !== storedMinutes) lockedChanges.push({ key, workDate });
        return;
      }
      const data: EntryData = { employeeId: args.employeeId, projectId: row.projectId, workDate, minutes: desired, task: row.task.trim(), billing: row.billing, ...(notes ? { notes } : {}) };
      if (desired === 0) {
        for (const entry of editable) operations.push({ kind: "cancel", id: entry.id, version: entry.version });
        return;
      }
      const [first, ...rest] = editable;
      if (!first) operations.push({ kind: "create", data });
      else if (first.minutes !== desired || (first.notes ?? undefined) !== notes || first.task !== data.task) operations.push({ kind: "edit", id: first.id, version: first.version, data });
      for (const entry of rest) operations.push({ kind: "cancel", id: entry.id, version: entry.version });
    });
  }
  for (const [cellKey, stored] of cells) {
    if (visited.has(cellKey)) continue;
    const [key = "", workDate = ""] = cellKey.split("@");
    if (stored.some((entry) => LOCKED_STATUSES.includes(entry.status))) lockedChanges.push({ key, workDate });
    else for (const entry of stored) operations.push({ kind: "cancel", id: entry.id, version: entry.version });
  }
  return { operations, lockedChanges };
}

/** Minutes to hours for display and input (quarter-hour precision). */
export function minutesToHours(minutes: number): number {
  return Math.round((minutes / 60) * 100) / 100;
}

/** Hours typed in the grid to stored minutes; NaN when the value is not a number. */
export function hoursToMinutes(hours: number): number {
  return Number.isFinite(hours) ? Math.round(hours * 60) : Number.NaN;
}
