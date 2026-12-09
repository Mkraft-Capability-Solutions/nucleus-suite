"use client";

import { Briefcase, CalendarClock, Clock, Coffee, Fingerprint, ServerCrash, type LucideIcon } from "lucide-react";
import { Callout, CheckList, FactList, SummaryHeadline, Timeline, type CheckItem, type Choice } from "@/components/ui/dialog-kit";
import { formatMinutes } from "./attendanceApi";
import { formatDate, type Tr } from "./useAttendanceText";

/** Mirrors REGULARIZATION_KINDS and createRegularizationSchema in src/server/attendance/regularization-workflow.ts. */
export const REGULARIZATION_KINDS = ["missing-punch", "official-duty", "late-arrival", "system-failure", "shift-correct", "break-correct"] as const;
export type RegFields = { date: string; kind: string; claimedIn: string; claimedOut: string; reason: string };

const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const REASON_MIN = 5;
const REASON_MAX = 500;
const MINUTES_PER_HOUR = 60;

export function kindLabel(tr: Tr, kind: string | null): string {
  switch (kind) {
    case "missing-punch": return tr("text_missing_punch_terminal_failure_forgot_to", "Missing Punch (Terminal failure / Forgot to punch)");
    case "official-duty": return tr("text_official_duty_client_visit_external_assi", "Official Duty (Client visit / External assignment)");
    case "late-arrival": return tr("text_late_arrival_transit_delay_emergency", "Late Arrival (Transit delay / Emergency)");
    case "system-failure": return tr("text_system_network_outage_at_turnstile", "System / Network Outage at Turnstile");
    case "shift-correct": return tr("text_kind_shift_correct", "Shift correction");
    case "break-correct": return tr("text_kind_break_correct", "Break correction");
    default: return kind ?? tr("text_not_available", "Not available");
  }
}

type Kind = (typeof REGULARIZATION_KINDS)[number];
const KIND_CARD: Record<Kind, { icon: LucideIcon; label: [string, string]; description: [string, string] }> = {
  "missing-punch": { icon: Fingerprint, label: ["text_kind_missing_punch", "Missing punch"], description: ["text_kind_missing_punch_hint", "The terminal failed or a punch was forgotten."] },
  "official-duty": { icon: Briefcase, label: ["text_kind_official_duty", "Official duty"], description: ["text_kind_official_duty_hint", "Working at a client site or on an external assignment."] },
  "late-arrival": { icon: Clock, label: ["text_kind_late_arrival", "Late arrival"], description: ["text_kind_late_arrival_hint", "Delayed in transit or by an emergency."] },
  "system-failure": { icon: ServerCrash, label: ["text_kind_system_failure", "System outage"], description: ["text_kind_system_failure_hint", "The network or turnstile was down."] },
  "shift-correct": { icon: CalendarClock, label: ["text_kind_shift_correct", "Shift correction"], description: ["text_kind_shift_correct_hint", "The day was recorded against the wrong shift."] },
  "break-correct": { icon: Coffee, label: ["text_kind_break_correct", "Break correction"], description: ["text_kind_break_correct_hint", "A break was recorded wrongly."] },
};

export function kindChoice(tr: Tr, kind: Kind): Choice<string> {
  const card = KIND_CARD[kind];
  return { value: kind, label: tr(card.label[0], card.label[1]), description: tr(card.description[0], card.description[1]), icon: card.icon };
}

function clockMinutes(value: string): number {
  const [hours = 0, minutes = 0] = value.split(":").map(Number);
  return hours * MINUTES_PER_HOUR + minutes;
}

/** Client rules mirroring the server schema; the server re-checks every one (and the payroll lock). */
export function validateRegularization(fields: RegFields, today: string, tr: Tr): Partial<Record<keyof RegFields, string>> {
  const next: Partial<Record<keyof RegFields, string>> = {};
  if (!ISO_DAY.test(fields.date)) next.date = tr("text_err_date", "Choose a date.");
  else if (fields.date > today) next.date = tr("text_err_future", "The date cannot be in the future.");
  if (!REGULARIZATION_KINDS.includes(fields.kind as Kind)) next.kind = tr("text_err_kind", "Choose a category.");
  if (fields.claimedIn && !CLOCK.test(fields.claimedIn)) next.claimedIn = tr("text_err_clock", "Use the 24-hour HH:MM format.");
  if (fields.claimedOut && !CLOCK.test(fields.claimedOut)) next.claimedOut = tr("text_err_clock", "Use the 24-hour HH:MM format.");
  if (!next.claimedIn && !next.claimedOut && fields.claimedIn && fields.claimedOut && fields.claimedIn >= fields.claimedOut) {
    next.claimedOut = tr("text_err_out_after_in", "The claimed out-time must be after the claimed in-time.");
  }
  const reason = fields.reason.trim();
  if (reason.length < REASON_MIN || reason.length > REASON_MAX) next.reason = tr("text_err_reason_5", "Give a reason of 5 to 500 characters.");
  return next;
}

/** Live summary: the claimed time, the day and category, the two-tier approval path and the checks. */
export function RegularizationSummary({ tr, locale, employeeName, fields, errors }: {
  tr: Tr; locale: string; employeeName: string; fields: RegFields; errors: Partial<Record<keyof RegFields, string>>;
}) {
  const missing = tr("text_not_available", "Not available");
  const both = fields.claimedIn && fields.claimedOut && !errors.claimedIn && !errors.claimedOut;
  const span = both ? formatMinutes(clockMinutes(fields.claimedOut) - clockMinutes(fields.claimedIn)) : null;
  const value = fields.claimedIn || fields.claimedOut
    ? tr("text_claimed_range", "{in} – {out}", { in: fields.claimedIn || missing, out: fields.claimedOut || missing })
    : tr("text_reg_no_times", "No times claimed");
  const checks: CheckItem[] = [
    errors.date ? { id: "date", severity: "block", text: errors.date } : { id: "date", severity: "ok", text: tr("text_reg_check_date", "The day is not in the future.") },
    errors.claimedOut || errors.claimedIn
      ? { id: "times", severity: "block", text: errors.claimedOut ?? errors.claimedIn ?? "" }
      : fields.kind === "missing-punch" && !fields.claimedIn && !fields.claimedOut
        ? { id: "times", severity: "info", text: tr("text_reg_check_times", "Add the time you actually punched so the time office can credit it.") }
        : { id: "times", severity: "ok", text: tr("text_reg_check_times_ok", "The claimed times are in order.") },
    errors.reason ? { id: "reason", severity: "block", text: errors.reason } : { id: "reason", severity: "ok", text: tr("text_reg_check_reason", "The justification is ready for review.") },
  ];
  return (
    <>
      <SummaryHeadline eyebrow={tr("text_reg_claimed", "Claimed time")} value={value} caption={span ? tr("text_reg_span", "{span} between the claimed punches", { span }) : employeeName} />
      <FactList label={tr("text_reg_summary", "Regularization summary")} items={[
        { id: "date", label: tr("AttendanceView_text_50", "Date"), value: formatDate(locale, fields.date) ?? missing },
        { id: "kind", label: tr("text_exception_category", "Exception Category"), value: kindLabel(tr, fields.kind) },
      ]} />
      <Timeline label={tr("text_reg_path", "Approval path")} items={[
        { id: "submit", title: tr("text_reg_path_submit", "You submit the request"), state: "current" },
        { id: "supervisor", title: tr("text_reg_path_supervisor", "Shift supervisor"), meta: tr("text_reg_path_supervisor_meta", "Approves or rejects first"), state: "pending" },
        { id: "office", title: tr("text_reg_path_office", "Time office"), meta: tr("text_reg_path_office_meta", "Settles and recalculates the day"), state: "pending" },
      ]} />
      <CheckList items={checks} label={tr("text_gp_checks", "Checks")} />
      <Callout tone="info">{tr("text_reg_policy", "Requests go to the shift supervisor first and then to the time office. A day locked for payroll cannot be regularized.")}</Callout>
    </>
  );
}
