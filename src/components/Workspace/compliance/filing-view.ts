import type { DialogTone, Fact } from "@/components/ui/dialog-kit";
import { NS, formatDate, type Translate } from "./api";
import type { DueBand, FilingRow } from "./types";

/** Display helpers shared by the filing popups: localized workflow words and the filing's facts from the register API. */

const STATUS_FALLBACK: Record<string, string> = {
  draft: "Draft", submitted: "Submitted", returned: "Returned", approved: "Approved", rejected: "Rejected",
  cancelled: "Cancelled", filed: "Filed", accepted: "Accepted by the authority",
};

const ACTION_FALLBACK: Record<string, string> = {
  submit: "Submit for approval", approve: "Approve", return: "Return for correction", reject: "Reject", cancel: "Cancel",
  file: "Record as filed", accept: "Record authority acknowledgement",
};

const ACTION_TONE: Record<string, DialogTone> = { submit: "info", approve: "ok", file: "ok", accept: "ok", return: "warn", reject: "danger", cancel: "danger" };

const BAND_TONE: Record<DueBand, DialogTone> = { overdue: "danger", due_soon: "warn", scheduled: "info", filed: "ok", closed: "neutral", unknown: "neutral" };

export function filingStatusLabel(t: Translate, status: string): string {
  return t(`${NS}.status_${status}`, STATUS_FALLBACK[status] ?? status);
}

export function filingActionLabel(t: Translate, action: string, serverLabel: string): string {
  return t(`${NS}.filing_action_${action}`, ACTION_FALLBACK[action] ?? serverLabel);
}

export function filingActionTone(action: string): DialogTone {
  return ACTION_TONE[action] ?? "info";
}

export function bandTone(band: DueBand): DialogTone {
  return BAND_TONE[band];
}

export function bandLabel(t: Translate, band: DueBand): string {
  const fallback: Record<DueBand, string> = { overdue: "Overdue", due_soon: "Due soon", scheduled: "Scheduled", filed: "Filed", closed: "Closed unfiled", unknown: "No due date" };
  return t(`${NS}.band_${band}`, fallback[band]);
}

/** "Due in 4 days" / "3 days late" from the register's own day counts (never recomputed on the client). */
export function timingText(t: Translate, filing: FilingRow): string | null {
  if (filing.lateByDays !== null && filing.lateByDays > 0) return t(`${NS}.filing_late_by`, "{days, plural, one {# day late} other {# days late}}", { days: filing.lateByDays });
  if (filing.daysUntilDue !== null && filing.daysUntilDue >= 0) return t(`${NS}.filing_due_in`, "{days, plural, =0 {Due today} one {Due in # day} other {Due in # days}}", { days: filing.daysUntilDue });
  if (filing.daysUntilDue !== null) return t(`${NS}.filing_overdue_by`, "{days, plural, one {# day overdue} other {# days overdue}}", { days: -filing.daysUntilDue });
  return null;
}

export function filingFacts(t: Translate, filing: FilingRow, locale: string): Fact[] {
  const nr = t(`${NS}.not_recorded`, "Not recorded");
  const timing = timingText(t, filing);
  const tone: Fact["tone"] = filing.band === "overdue" ? "danger" : filing.band === "due_soon" ? "warn" : undefined;
  return [
    { id: "form", label: t(`${NS}.receipt_form`, "Form"), value: filing.formCode ?? nr },
    { id: "jurisdiction", label: t(`${NS}.receipt_jurisdiction`, "Jurisdiction"), value: filing.stateCode ?? nr },
    { id: "period", label: t(`${NS}.receipt_period`, "Wage period"), value: filing.period ?? nr },
    { id: "due", label: t(`${NS}.filing_due_date`, "Due date"), value: formatDate(filing.dueDate, locale) ?? t(`${NS}.band_unknown`, "No due date"), tone },
    ...(timing ? [{ id: "timing", label: t(`${NS}.filing_timing`, "Timing"), value: timing, tone }] : []),
    { id: "owner", label: t(`${NS}.filing_owner`, "Owner"), value: filing.owner || nr },
  ];
}
