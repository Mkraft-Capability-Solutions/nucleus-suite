import type { EntryStatus, GridRow, WeekGrid, WeekStatus } from "./week";

/** Response shapes of /api/v1/timesheets/week, shared by the module and the screen. */

export type TimesheetScope = "all" | "team" | "self";
export type TimesheetViewer = { employeeId: string | null; scope: TimesheetScope; canWrite: boolean; canApprove: boolean; canViewTeam: boolean };
export type ProjectOption = { id: string; code: string | null; name: string; client: string | null; startDate: string | null; endDate: string | null };
export type HistoryWeek = { weekStart: string; totalMinutes: number; billableMinutes: number; daysLogged: number; statuses: EntryStatus[] };

export type MyWeek = {
  view: "mine";
  viewer: TimesheetViewer;
  week: WeekGrid & { reasons: string[] };
  projects: ProjectOption[];
  taskSuggestions: Record<string, string[]>;
  history: HistoryWeek[];
};

export type TeamMemberWeek = {
  employeeId: string;
  name: string;
  employeeCode: string | null;
  totalMinutes: number;
  billableMinutes: number;
  daysLogged: number;
  status: WeekStatus;
  rows: GridRow[];
  dayTotals: number[];
};

export type TeamWeek = { view: "team"; viewer: TimesheetViewer; weekStart: string; dates: string[]; scope: TimesheetScope; members: TeamMemberWeek[]; projects: ProjectOption[] };

export type DecisionResult = { employeeId: string; weekStart: string; decision: "approve" | "return" | "reject"; decided: number; status: WeekStatus };
