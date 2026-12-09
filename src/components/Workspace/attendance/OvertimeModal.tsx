"use client";

import { useRef, useState, type FormEvent } from "react";
import { Briefcase, CalendarOff, Flag, PartyPopper, Timer } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  Callout, CheckList, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, Hint, InlineError, KitDialog, NumberStepper, PersonChip, StatTiles,
  type CheckItem, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { errorFields, errorMessage, formatMinutes, newIdempotencyKey, sendJson, type LedgerRow } from "./attendanceApi";
import popup from "./AttendancePopups.module.css";
import { formatDate, type Tr } from "./useAttendanceText";

type Notify = (title: string, message: string, tone: "success" | "error" | "info") => void;

/** Mirrors createOtRequestSchema in src/server/ot/service.ts (30-480 minutes, four day types). */
const DAY_TYPES = ["working_day", "rest_day", "holiday", "national_holiday"] as const;
type DayType = (typeof DAY_TYPES)[number];
const MIN_MINUTES = 30;
const MAX_MINUTES = 480;
const MINUTES_PER_HOUR = 60;
const HOUR_STEP = 0.5;
const REASON_MAX = 500;
const DAY_ICON: Record<DayType, typeof Briefcase> = { working_day: Briefcase, rest_day: CalendarOff, holiday: PartyPopper, national_holiday: Flag };

function dayTypeLabel(tr: Tr, value: DayType): string {
  switch (value) {
    case "working_day": return tr("text_ot_working_day", "Working day overtime");
    case "rest_day": return tr("text_ot_rest_day", "Weekly off / rest day overtime");
    case "holiday": return tr("text_ot_holiday", "Holiday overtime");
    case "national_holiday": return tr("text_ot_national_holiday", "National holiday overtime");
    default: {
      const unreachable: never = value;
      return String(unreachable);
    }
  }
}

function initialDayType(row: LedgerRow): DayType {
  const value = (row.day_type ?? "").toLowerCase();
  if (value.includes("national")) return "national_holiday";
  if (value.includes("holiday")) return "holiday";
  if (value.includes("off") || value.includes("rest")) return "rest_day";
  return "working_day";
}

/** Tag overtime for one ledger day (form popup): hours, the day type that sets the policy rate and the justification. */
export default function OvertimeModal({ tr, locale, row, onClose, onSaved, notify }: {
  tr: Tr;
  locale: string;
  row: LedgerRow;
  onClose: () => void;
  onSaved: () => void;
  notify: Notify;
}) {
  const stored = row.ot_minutes && row.ot_minutes >= MIN_MINUTES ? Math.min(row.ot_minutes, MAX_MINUTES) : null;
  const [hours, setHours] = useState(stored ? String(Math.round((stored / MINUTES_PER_HOUR) / HOUR_STEP) * HOUR_STEP) : "");
  const [dayType, setDayType] = useState<DayType>(initialDayType(row));
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);
  const changed = () => { keyRef.current = null; };
  const missing = tr("text_not_available", "Not available");
  const name = row.employee_name ?? row.employee_code ?? missing;
  const minutes = Math.round(Number(hours) * MINUTES_PER_HOUR);
  const hoursValid = hours.trim() !== "" && Number.isFinite(minutes) && minutes >= MIN_MINUTES && minutes <= MAX_MINUTES;
  const reasonValid = reason.trim().length >= 1 && reason.trim().length <= REASON_MAX;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const next: Record<string, string> = {};
    if (!row.date) next.attendanceDate = tr("text_err_no_date", "This day has no date, so overtime cannot be tagged.");
    if (!hoursValid) next.otMinutes = tr("text_err_ot_range", "Enter between 0.5 and 8 hours.");
    if (!reasonValid) next.reason = tr("text_err_ot_reason", "Give a justification of up to 500 characters.");
    setErrors(next);
    if (Object.keys(next).length > 0) {
      document.getElementById(next.otMinutes ? "ot-hours" : "ot-reason")?.focus();
      return;
    }
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setServerError(null);
    try {
      await sendJson("/api/v1/ot-requests", { employeeId: row.employee_id, attendanceDate: row.date, otMinutes: minutes, dayType, reason: reason.trim() }, keyRef.current, tr("text_ot_failed", "The overtime request could not be saved."));
      keyRef.current = null;
      notify(tr("text_ot_saved_title", "Overtime tagged"), tr("text_ot_saved", "{hours} h submitted for {name}; it now waits for approval.", { hours: formatMinutes(minutes) ?? missing, name }), "success");
      onSaved();
      onClose();
    } catch (error) {
      setErrors(errorFields(error));
      setServerError(errorMessage(error, tr("text_ot_failed", "The overtime request could not be saved.")));
    } finally {
      setBusy(false);
    }
  };

  const checks: CheckItem[] = [
    !row.date ? { id: "date", severity: "block", text: tr("text_err_no_date", "This day has no date, so overtime cannot be tagged.") } : { id: "date", severity: "ok", text: tr("text_ot_check_date", "Tagged against {date}.", { date: formatDate(locale, row.date) ?? row.date }) },
    hoursValid ? { id: "hours", severity: "ok", text: tr("text_ot_check_hours", "Within the 0.5 to 8 hour limit.") } : { id: "hours", severity: "block", text: tr("text_err_ot_range", "Enter between 0.5 and 8 hours.") },
  ];
  if (hoursValid && row.ot_minutes !== null && minutes > row.ot_minutes) checks.push({ id: "more", severity: "warn", text: tr("text_ot_check_more", "More than the {ot} of overtime stored for the day.", { ot: formatMinutes(row.ot_minutes) ?? missing }) });

  const status: FootStatusValue = serverError
    ? { tone: "failed", text: serverError }
    : !row.date ? { tone: "block", text: tr("text_err_no_date", "This day has no date, so overtime cannot be tagged.") }
      : !hoursValid || !reasonValid ? { tone: "idle", text: tr("text_ot_foot_idle", "Enter the overtime hours and a justification.") }
        : { tone: "ready", text: tr("text_ot_foot_ready", "Submitting tags {hours} h of {type} for {name}; it then waits for approval.", { hours: formatMinutes(minutes) ?? missing, type: dayTypeLabel(tr, dayType), name }) };

  return (
    <KitDialog archetype="form" open onClose={onClose} busy={busy} labelledBy="ot-title">
      <DialogFrame titleId="ot-title" title={tr("text_tag_approve_overtime", "Tag / Approve Overtime")}
        subtitle={tr("text_ot_subtitle", "{date} · Shift {shift}", { date: formatDate(locale, row.date) ?? missing, shift: row.shift_applied ?? missing })}
        icon={Timer} tone="ok" onSubmit={(event) => void submit(event)} onClose={onClose} closeLabel={tr("text_close", "Close")} closeDisabled={busy}
        headerExtra={<PersonChip label={tr("text_employee_label", "Employee:")} name={name} meta={[row.employee_code, row.worker_category_code]} locale={locale} />}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{tr("text_cancel", "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy}>{busy ? tr("text_saving", "Saving…") : tr("text_confirm_tag_ot", "Confirm & Tag OT")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={tr("text_ot_summary", "Overtime summary")} aside={(
          <>
            <StatTiles items={[
              { id: "net", label: tr("text_net_working", "Net Working"), value: formatMinutes(row.net_minutes) ?? missing },
              { id: "stored", label: tr("text_ot_stored", "Stored OT"), value: formatMinutes(row.ot_minutes) ?? missing, tone: "info" },
              { id: "claimed", label: tr("text_ot_claimed", "Claimed"), value: hoursValid ? formatMinutes(minutes) ?? missing : missing, tone: "ok" },
            ]} />
            <FactList label={tr("text_ot_summary", "Overtime summary")} items={[
              { id: "date", label: tr("AttendanceView_text_50", "Date"), value: formatDate(locale, row.date) ?? missing },
              { id: "shift", label: tr("text_ot_shift", "Shift"), value: row.shift_applied ?? missing },
              { id: "type", label: tr("text_ot_day_type_short", "Day type"), value: dayTypeLabel(tr, dayType) },
            ]} />
            <CheckList items={checks} label={tr("text_gp_checks", "Checks")} />
            <Callout tone="info">{tr("text_ot_rate_note", "The overtime rate and eligibility are applied by the server from the employee's policy.")}</Callout>
          </>
        )}>
          {serverError ? <InlineError message={serverError} /> : null}
          {errors.attendanceDate ? <InlineError message={errors.attendanceDate} /> : null}
          <DialogSection id="ot-hours-head" step={1} done={hoursValid} title={tr("text_overtime_hours_hours", "Overtime Hours (Hours)")}>
            <NumberStepper id="ot-hours" value={hours} step={HOUR_STEP} min={HOUR_STEP} max={MAX_MINUTES / MINUTES_PER_HOUR} invalid={Boolean(errors.otMinutes)} describedBy="ot-hours-hint"
              decrementLabel={tr("text_ot_less", "Half an hour less")} incrementLabel={tr("text_ot_more", "Half an hour more")} onChange={(value) => { changed(); setHours(value); }} />
            {errors.otMinutes ? <InlineError message={errors.otMinutes} /> : <Hint id="ot-hours-hint">{tr("text_ot_hours_hint", "Between 0.5 and 8 hours, in half-hour steps.")}</Hint>}
          </DialogSection>
          <DialogSection id="ot-daytype-head" step={2} done title={tr("text_ot_day_type", "Day type (sets the policy rate)")}>
            <ChoiceCards<DayType> name="ot-daytype" labelledBy="ot-daytype-head" firstId="ot-daytype" value={dayType} onChange={(value) => { changed(); setDayType(value); }}
              options={DAY_TYPES.map((value) => ({ value, label: dayTypeLabel(tr, value), icon: DAY_ICON[value], tone: value === "working_day" ? ("info" as const) : ("warn" as const) }))} />
          </DialogSection>
          <DialogSection id="ot-reason-head" step={3} done={reasonValid} title={tr("text_approval_justification_project_code", "Approval Justification / Project Code")} grow>
            <FilledField as="textarea" id="ot-reason" className={popup.grow} required maxLength={REASON_MAX} label={tr("text_approval_justification_project_code", "Approval Justification / Project Code")} value={reason}
              onChange={(event) => { changed(); setReason(event.target.value); }} error={errors.reason}
              hint={tr("placeholder_eg_critical_deployment_production_ramp-u", "e.g. Critical deployment / production ramp-up")} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
