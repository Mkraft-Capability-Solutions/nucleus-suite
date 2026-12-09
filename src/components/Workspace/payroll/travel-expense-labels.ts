import type { Translate } from "./payroll-client";

/**
 * Localised labels for the travel & expense desk's server vocabularies (status, action, category, request type,
 * transport mode, policy issue). Each key is written out literally so the locale sync can find it; an unknown
 * value falls back to its raw code, which is honest for an enum the screen has not been taught yet.
 */

export const TE = "components.Workspace.TravelExpense";

export function deskStatusLabel(t: Translate, status: string): string {
  switch (status) {
    case "draft": return t(`${TE}.text_status_draft`, "Draft");
    case "submitted": return t(`${TE}.text_status_submitted`, "Awaiting manager");
    case "manager_approved": return t(`${TE}.text_status_manager_approved`, "Awaiting finance");
    case "approved": return t(`${TE}.text_status_approved`, "Approved");
    case "advance_paid": return t(`${TE}.text_status_advance_paid`, "Advance paid");
    case "settled": return t(`${TE}.text_status_settled`, "Settled");
    case "completed": return t(`${TE}.text_status_completed`, "Completed");
    case "payroll_scheduled": return t(`${TE}.text_status_payroll_scheduled`, "Scheduled in payroll");
    case "reimbursed": return t(`${TE}.text_status_reimbursed`, "Reimbursed");
    case "returned": return t(`${TE}.text_status_returned`, "Returned for changes");
    case "rejected": return t(`${TE}.text_status_rejected`, "Rejected");
    case "cancelled": return t(`${TE}.text_status_cancelled`, "Cancelled");
    default: return status;
  }
}

/** Badge tone per status (token classes are applied by the caller). */
export function deskStatusTone(status: string): "ok" | "pending" | "danger" | "info" {
  if (["approved", "advance_paid", "settled", "completed", "payroll_scheduled", "reimbursed"].includes(status)) return "ok";
  if (["submitted", "manager_approved", "returned"].includes(status)) return "pending";
  if (["rejected", "cancelled"].includes(status)) return "danger";
  return "info";
}

/** Intent of a desk action for the app-wide action button look; undefined keeps the button's own class. */
export function deskActionIntent(action: string): "success" | "danger" | undefined {
  switch (action) {
    case "submit": case "approve": case "financeApprove": return "success";
    case "reject": case "cancel": return "danger";
    default: return undefined;
  }
}

export function deskActionLabel(t: Translate, action: string): string {
  switch (action) {
    case "edit": return t(`${TE}.text_action_edit`, "Edit");
    case "submit": return t(`${TE}.text_action_submit`, "Submit");
    case "cancel": return t(`${TE}.text_action_cancel`, "Cancel request");
    case "approve": return t(`${TE}.text_action_approve`, "Approve");
    case "financeApprove": return t(`${TE}.text_action_finance_approve`, "Finance approve");
    case "return": return t(`${TE}.text_action_return`, "Return");
    case "reject": return t(`${TE}.text_action_reject`, "Reject");
    case "disburseAdvance": return t(`${TE}.text_action_disburse_advance`, "Disburse advance");
    case "settle": return t(`${TE}.text_action_settle`, "Settle trip");
    case "schedulePayroll": return t(`${TE}.text_action_schedule_payroll`, "Pay through payroll");
    case "reimburse": return t(`${TE}.text_action_reimburse`, "Mark reimbursed");
    default: return action;
  }
}

export function claimCategoryLabel(t: Translate, category: string): string {
  switch (category) {
    case "fuel_conveyance": return t(`${TE}.text_cat_fuel_conveyance`, "Fuel / conveyance");
    case "telephone_internet": return t(`${TE}.text_cat_telephone_internet`, "Telephone / internet");
    case "medical": return t(`${TE}.text_cat_medical`, "Medical");
    case "books_and_periodicals": return t(`${TE}.text_cat_books_and_periodicals`, "Books and periodicals");
    case "travel": return t(`${TE}.text_cat_travel`, "Travel");
    case "relocation": return t(`${TE}.text_cat_relocation`, "Relocation");
    case "professional_development": return t(`${TE}.text_cat_professional_development`, "Professional development");
    case "meal": return t(`${TE}.text_cat_meal`, "Meal");
    case "other": return t(`${TE}.text_cat_other`, "Other");
    case "transport": return t(`${TE}.text_cat_transport`, "Transport");
    case "accommodation": return t(`${TE}.text_cat_accommodation`, "Accommodation");
    default: return category;
  }
}

export function requestTypeLabel(t: Translate, type: string): string {
  switch (type) {
    case "business_travel": return t(`${TE}.text_type_business_travel`, "Business travel");
    case "local_duty": return t(`${TE}.text_type_local_duty`, "Local duty");
    case "field_visit": return t(`${TE}.text_type_field_visit`, "Field visit");
    default: return type;
  }
}

export function transportLabel(t: Translate, mode: string): string {
  switch (mode) {
    case "rail": return t(`${TE}.text_mode_rail`, "Rail");
    case "air": return t(`${TE}.text_mode_air`, "Air");
    case "road": return t(`${TE}.text_mode_road`, "Road");
    case "company_vehicle": return t(`${TE}.text_mode_company_vehicle`, "Company vehicle");
    default: return mode;
  }
}

export function policyIssueLabel(t: Translate, issue: string): string {
  switch (issue) {
    case "OVER_LIMIT": return t(`${TE}.text_issue_over_limit`, "Above the category limit — not allowed by policy.");
    case "RECEIPT_REQUIRED": return t(`${TE}.text_issue_receipt_required`, "A receipt is required for this amount.");
    case "JUSTIFICATION_REQUIRED": return t(`${TE}.text_issue_justification_required`, "Above the category limit — add a justification of at least 10 characters.");
    default: return issue;
  }
}

export function actingAsLabel(t: Translate, actingAs: string): string {
  switch (actingAs) {
    case "manager": return t(`${TE}.text_as_manager`, "Reporting manager");
    case "override": return t(`${TE}.text_as_override`, "Approver standing in for the manager");
    case "finance": return t(`${TE}.text_as_finance`, "Finance");
    default: return actingAs;
  }
}
