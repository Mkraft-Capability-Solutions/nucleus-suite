import type { Translate } from "../../workspaceHttp";
import { formatDate } from "../parts";
import { IM_NS, type ActionName, type Clearance, type EligibilityCheck, type GateReason, type Stage } from "./types";

const STAGE_LABELS: Record<Stage, [string, string]> = {
  applied: ["stage_applied", "Applied"],
  screening: ["stage_screening", "Screening"],
  interview: ["stage_interview", "Interview"],
  selected: ["stage_selected", "Selected"],
  handed_off: ["stage_handed_off", "Handed off to transfer"],
  declined: ["stage_declined", "Declined"],
  withdrawn: ["stage_withdrawn", "Withdrawn"],
};

export function stageLabel(t: Translate, stage: Stage): string {
  const [key, fallback] = STAGE_LABELS[stage];
  return t(`${IM_NS}.${key}`, fallback);
}

const REASONS: Record<GateReason, [string, string]> = {
  ok: ["reason_ok", "Available"],
  terminal: ["reason_terminal", "This application is closed."],
  self_decision: ["reason_self_decision", "Nobody may decide their own application."],
  not_manager: ["reason_not_manager", "Only the applicant's current manager can acknowledge."],
  already_acknowledged: ["reason_already_acknowledged", "The manager has already acknowledged."],
  no_manager: ["reason_no_manager", "No current manager is on record for this applicant."],
  needs_recruiter: ["reason_needs_recruiter", "Only a recruiter can move internal applicants."],
  awaiting_manager: ["reason_awaiting_manager", "Waiting for the current manager's acknowledgement or the end of the notice window."],
  no_next_stage: ["reason_no_next_stage", "Hand the selected applicant off to the transfer workflow instead."],
  not_selected: ["reason_not_selected", "Only a selected applicant can be handed off."],
  not_applicant: ["reason_not_applicant", "Only the applicant can withdraw."],
};

export function reasonLabel(t: Translate, reason: GateReason): string {
  const [key, fallback] = REASONS[reason];
  return t(`${IM_NS}.${key}`, fallback);
}

export function actionLabel(t: Translate, action: ActionName, nextStage: Stage | undefined): string {
  switch (action) {
    case "acknowledge":
      return t(`${IM_NS}.action_acknowledge`, "Acknowledge");
    case "advance":
      return t(`${IM_NS}.action_advance`, "Move to {stage}", { stage: nextStage ? stageLabel(t, nextStage) : "" });
    case "decline":
      return t(`${IM_NS}.action_decline`, "Decline");
    case "withdraw":
      return t(`${IM_NS}.action_withdraw`, "Withdraw");
    case "handoff":
      return t(`${IM_NS}.action_handoff`, "Hand off to transfer");
    default: {
      const exhaustive: never = action;
      return exhaustive;
    }
  }
}

function actualText(t: Translate, value: number | string | null, locale: string): string {
  if (value === null) return t(`${IM_NS}.rule_actual_unknown`, "not recorded");
  return typeof value === "number" ? new Intl.NumberFormat(locale || undefined, { maximumFractionDigits: 1 }).format(value) : value;
}

export function checkLabel(t: Translate, check: EligibilityCheck, locale: string): string {
  switch (check.rule) {
    case "active":
      return t(`${IM_NS}.rule_active`, "Active employment");
    case "window":
      return t(`${IM_NS}.rule_window`, "Within the application window");
    case "not_hiring_manager":
      return t(`${IM_NS}.rule_not_hiring_manager`, "Not the hiring manager of this role");
    case "tenure":
      return t(`${IM_NS}.rule_tenure`, "At least {required} months of service (you: {actual})", { required: actualText(t, check.required, locale), actual: actualText(t, check.actual, locale) });
    case "rating":
      return t(`${IM_NS}.rule_rating`, "Last rating of at least {required} (you: {actual})", { required: actualText(t, check.required, locale), actual: actualText(t, check.actual, locale) });
    default: {
      const exhaustive: never = check.rule;
      return exhaustive;
    }
  }
}

export function clearanceLabel(t: Translate, clearance: Clearance, acknowledgedAt: string | null, locale: string): string {
  switch (clearance.reason) {
    case "acknowledged":
      return t(`${IM_NS}.ack_done`, "Acknowledged {date}", { date: formatDate(acknowledgedAt, locale) });
    case "no_manager":
      return t(`${IM_NS}.ack_no_manager`, "No manager on record");
    case "notice_elapsed":
      return t(`${IM_NS}.ack_elapsed`, "Notice window ended {date}", { date: formatDate(clearance.noticeEndsOn, locale) });
    case "awaiting_acknowledgement":
      return clearance.noticeEndsOn
        ? t(`${IM_NS}.ack_pending_until`, "Awaiting manager until {date}", { date: formatDate(clearance.noticeEndsOn, locale) })
        : t(`${IM_NS}.ack_pending`, "Awaiting manager acknowledgement");
    default: {
      const exhaustive: never = clearance.reason;
      return exhaustive;
    }
  }
}

export function stageTone(stage: Stage): "info" | "pending" | "success" | "danger" | "muted" | "purple" {
  switch (stage) {
    case "applied":
      return "pending";
    case "screening":
    case "interview":
      return "info";
    case "selected":
      return "purple";
    case "handed_off":
      return "success";
    case "declined":
      return "danger";
    case "withdrawn":
      return "muted";
    default: {
      const exhaustive: never = stage;
      return exhaustive;
    }
  }
}

const MOBILITY_STATUS: Record<string, [string, string]> = {
  draft: ["mobility_draft", "Draft"],
  submitted: ["mobility_submitted", "Awaiting approval"],
  approved: ["mobility_approved", "Approved"],
  returned: ["mobility_returned", "Returned for changes"],
  rejected: ["mobility_rejected", "Rejected"],
  cancelled: ["mobility_cancelled", "Cancelled"],
  completed: ["mobility_completed", "Completed"],
};

/** The transfer request's own workflow state, from the existing mobility workflow. */
export function mobilityStatusLabel(t: Translate, status: string | null): string {
  const entry = status ? MOBILITY_STATUS[status] : undefined;
  return entry ? t(`${IM_NS}.${entry[0]}`, entry[1]) : t("common.not_available", "Not available");
}
