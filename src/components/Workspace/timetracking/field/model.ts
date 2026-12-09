import type { VisitAction, VisitOutcome, VisitStatus } from "@/lib/field-visits/visits";
import type { Tone } from "../format";

export const NS = "components.Workspace.FieldStaffScreen";

export const STATUS_TONE: Record<VisitStatus, Tone> = { checked_in: "info", completed: "neutral", verified: "ok", flagged: "flag", cancelled: "neutral" };
export const STATUS_KEY: Record<VisitStatus, string> = { checked_in: "status_checked_in", completed: "status_completed", verified: "status_verified", flagged: "status_flagged", cancelled: "status_cancelled" };
export const OUTCOME_KEY: Record<VisitOutcome, string> = { completed: "outcome_completed", follow_up: "outcome_follow_up", rescheduled: "outcome_rescheduled", not_met: "outcome_not_met" };

/** Dialog copy per reason-bearing action. */
export const REASON_ACTION: Record<Exclude<VisitAction, "check-out">, { title: string; label: string; required: boolean; toast: string }> = {
  cancel: { title: "cancel_visit", label: "cancel_reason", required: true, toast: "cancelled_title" },
  flag: { title: "flag", label: "flag_reason", required: true, toast: "reviewed_title" },
  verify: { title: "verify", label: "verify_comment", required: false, toast: "reviewed_title" },
};

/** Locale key per API error code a visit write can answer with. */
export const VISIT_ERROR_KEY: Record<string, string> = {
  EMPLOYEE_LINK_REQUIRED: "no_employee",
};
