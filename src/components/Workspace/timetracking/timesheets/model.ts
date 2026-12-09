import type { ProjectOption } from "@/lib/timesheets/api-types";
import type { WeekIssue, WeekStatus } from "@/lib/timesheets/week";
import type { Tone } from "../format";

export const NS = "components.Workspace.TimesheetsScreen";

export const WEEK_STATUS_TONE: Record<WeekStatus, Tone> = {
  empty: "neutral", draft: "neutral", returned: "pending", submitted: "info", partial: "info", approved: "ok", rejected: "flag",
};

export const WEEK_STATUS_KEY: Record<WeekStatus, string> = {
  empty: "status_empty", draft: "status_draft", returned: "status_returned", submitted: "status_submitted", partial: "status_partial", approved: "status_approved", rejected: "status_rejected",
};

/** Locale key per grid issue code (src/lib/timesheets/week.ts weekIssues). */
export const ISSUE_KEY: Record<WeekIssue["code"], string> = {
  invalid_minutes: "invalid_hours",
  day_over_limit: "day_over_limit",
  project_required: "project_required",
  task_required: "task_required",
  duplicate_row: "duplicate_row",
  too_many_rows: "invalid_hours",
};

/** Locale key per API error code the save can answer with. */
export const SAVE_ERROR_KEY: Record<string, string> = {
  TIMESHEET_LOCKED: "locked_note",
  NOTHING_TO_SUBMIT: "nothing_to_submit",
  VALIDATION_FAILED: "invalid_hours",
  PROJECT_NOT_BOOKABLE: "no_projects",
};

export function projectLabel(project: ProjectOption | undefined, fallback: string): string {
  if (!project) return fallback;
  return project.code && project.code !== project.name ? `${project.code} · ${project.name}` : project.name;
}
