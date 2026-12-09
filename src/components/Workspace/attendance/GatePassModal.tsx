"use client";

import { useRef, useState, type FormEvent } from "react";
import { Briefcase, KeyRound, UserRound } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, KitDialog, PersonChip, Segmented, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { useTranslation } from "@/context/I18nContext";
import { picklistValues } from "@/lib/picklists";
import { errorFields, errorMessage, newIdempotencyKey, sendJson, todayIso, type SessionStrip } from "./attendanceApi";
import popup from "./AttendancePopups.module.css";
import { GatePassSummary, hoursText } from "./GatePassSummary";
import { formatDate, type Tr } from "./useAttendanceText";

type Notify = (title: string, message: string, tone: "success" | "error" | "info") => void;

/** Mirrors requestGatePassSchema in src/server/attendance/service.ts: a pass is 2 or 4 hours. */
const SERVER_DURATIONS = [120, 240] as const;
const PASS_TYPES = picklistValues("PL_GATE_PASS_TYPE");
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const REASON_MIN = 4;
const REASON_MAX = 300;

type Fields = { passType: string; date: string; fromTime: string; minutes: string; reason: string };
type Errors = Partial<Record<keyof Fields, string>>;
const FIELD_ORDER: ReadonlyArray<keyof Fields> = ["passType", "date", "fromTime", "minutes", "reason"];
const FIELD_ID: Record<keyof Fields, string> = { passType: "gp-passType", date: "gp-date", fromTime: "gp-fromTime", minutes: "gp-minutes", reason: "gp-reason" };

const blank = (): Fields => ({ passType: "personal", date: todayIso(), fromTime: "", minutes: "", reason: "" });

/** Request a gate pass (form popup): the pass type as cards, when and how long, the reason, beside a live allowance summary. */
export default function GatePassModal({ tr, open, employeeId, employeeName, allowance, onClose, onSaved, notify }: {
  tr: Tr;
  open: boolean;
  employeeId: string;
  employeeName: string;
  allowance: SessionStrip["gatePassAllowance"] | null;
  onClose: () => void;
  onSaved: () => void;
  notify: Notify;
}) {
  const { locale } = useTranslation();
  const [fields, setFields] = useState<Fields>(blank);
  const [errors, setErrors] = useState<Errors>({});
  const [attempted, setAttempted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);
  const durations = allowance && allowance.allowedMinutes.length > 0
    ? SERVER_DURATIONS.filter((minutes) => allowance.allowedMinutes.includes(minutes))
    : [...SERVER_DURATIONS];

  const set = (name: keyof Fields, value: string) => {
    keyRef.current = null; // a changed payload is a new logical submit
    setFields((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
  };

  const validate = (): Errors => {
    const next: Errors = {};
    if (!PASS_TYPES.includes(fields.passType as (typeof PASS_TYPES)[number])) next.passType = tr("text_err_pass_type", "Choose a pass type.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fields.date)) next.date = tr("text_err_date", "Choose a date.");
    if (fields.fromTime && !CLOCK.test(fields.fromTime)) next.fromTime = tr("text_err_clock", "Use the 24-hour HH:MM format.");
    if (!durations.includes(Number(fields.minutes) as (typeof SERVER_DURATIONS)[number])) next.minutes = tr("text_err_duration", "Choose 2 hours or 4 hours.");
    const reason = fields.reason.trim();
    if (reason.length < REASON_MIN || reason.length > REASON_MAX) next.reason = tr("text_err_reason_4", "Give a reason of 4 to 300 characters.");
    return next;
  };
  const live = validate();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setAttempted(true);
    setErrors(live);
    const first = FIELD_ORDER.find((name) => live[name]);
    if (first) {
      (document.getElementById(FIELD_ID[first]) ?? document.querySelector<HTMLInputElement>(`input[name="${FIELD_ID[first]}"]`))?.focus();
      return;
    }
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setServerError(null);
    try {
      await sendJson("/api/v1/gate-passes", {
        employeeId, date: fields.date, passType: fields.passType, minutes: Number(fields.minutes), reason: fields.reason.trim(),
        ...(fields.fromTime ? { fromTime: fields.fromTime } : {}),
      }, keyRef.current, tr("text_gp_failed", "The gate pass could not be requested."));
      keyRef.current = null;
      notify(tr("text_gp_requested_title", "Gate pass requested"), tr("text_gp_requested", "Your request is waiting for approval."), "success");
      setFields(blank());
      setAttempted(false);
      onSaved();
      onClose();
    } catch (error) {
      setErrors((current) => ({ ...current, ...errorFields(error) }));
      setServerError(errorMessage(error, tr("text_gp_failed", "The gate pass could not be requested.")));
    } finally {
      setBusy(false);
    }
  };

  const minutes = Number(fields.minutes) || 0;
  const official = fields.passType === "official";
  const typeLabel = official ? tr("text_pass_type_official", "Official duty") : tr("text_pass_type_personal", "Personal");
  const status: FootStatusValue = serverError
    ? { tone: "failed", text: serverError }
    : attempted && Object.keys(live).length > 0
      ? { tone: "block", text: tr("text_form_fix_fields", "Fix the highlighted fields to continue.") }
      : Object.keys(live).length > 0
        ? { tone: "idle", text: tr("text_gp_foot_idle", "Choose the pass type, date and duration, and give a reason.") }
        : { tone: "ready", text: tr("text_gp_foot_ready", "Submitting requests a gate pass of {duration} ({type}) on {date}; it then waits for approval.", { duration: hoursText(locale, minutes), type: typeLabel, date: formatDate(locale, fields.date) ?? fields.date }) };

  return (
    <KitDialog archetype="form" open={open} onClose={onClose} busy={busy} labelledBy="gate-pass-title">
      <DialogFrame titleId="gate-pass-title" title={tr("AttendanceView_text_113", "Request Gate Pass")} subtitle={tr("text_gp_subtitle", "Leave the premises during your shift with approval.")}
        icon={KeyRound} onSubmit={(event) => void submit(event)} onClose={onClose} closeLabel={tr("text_close", "Close")} closeDisabled={busy}
        headerExtra={<PersonChip label={tr("text_employee_label", "Employee:")} name={employeeName} locale={locale} />}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{tr("text_cancel", "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy}>{busy ? tr("text_saving", "Saving…") : tr("AttendanceView_text_134", "Submit Request")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={tr("text_gp_summary", "Gate pass summary")}
          aside={<GatePassSummary tr={tr} locale={locale} employeeName={employeeName} passType={fields.passType} date={fields.date} fromTime={fields.fromTime} minutes={minutes} reasonLength={fields.reason.trim().length} allowance={allowance} />}>
          {serverError ? <InlineError message={serverError} /> : null}
          <DialogSection id="gp-type-head" step={1} done={!live.passType} title={tr("AttendanceView_text_121", "Pass Type")}>
            <ChoiceCards<string> name="gp-passType" labelledBy="gp-type-head" firstId="gp-passType" value={fields.passType} onChange={(value) => set("passType", value)} invalid={Boolean(errors.passType)}
              options={PASS_TYPES.map((value) => value === "official"
                ? { value, label: tr("text_pass_type_official", "Official duty"), description: tr("text_pass_official", "Official duty / client site visit"), icon: Briefcase, tone: "info" as const }
                : { value, label: tr("text_pass_type_personal", "Personal"), description: tr("text_pass_personal", "Personal permission (counts against the monthly allowance)"), icon: UserRound, tone: "warn" as const })} />
            {errors.passType ? <InlineError message={errors.passType} /> : null}
          </DialogSection>
          <DialogSection id="gp-when-head" step={2} done={!live.date && !live.fromTime && !live.minutes} title={tr("text_gp_when", "When and how long")}>
            <DialogGrid columns={3}>
              <FilledField id="gp-date" type="date" required label={tr("AttendanceView_text_50", "Date")} value={fields.date} onChange={(event) => set("date", event.target.value)} error={errors.date} />
              <FilledField id="gp-fromTime" type="time" label={tr("text_from_time_optional", "Leaving at (optional)")} value={fields.fromTime} onChange={(event) => set("fromTime", event.target.value)} error={errors.fromTime} />
              <Segmented name="gp-minutes" legend={tr("text_gp_duration", "Duration")} value={fields.minutes} onChange={(value) => set("minutes", value)}
                options={durations.map((value) => ({ value: String(value), label: hoursText(locale, value) }))} />
            </DialogGrid>
            {errors.minutes ? <InlineError message={errors.minutes} /> : null}
          </DialogSection>
          <DialogSection id="gp-reason-head" step={3} done={!live.reason} title={tr("AttendanceView_text_131", "Reason / Purpose")} grow>
            <FilledField as="textarea" id="gp-reason" className={popup.grow} required label={tr("AttendanceView_text_131", "Reason / Purpose")} value={fields.reason} maxLength={REASON_MAX}
              onChange={(event) => set("reason", event.target.value)} error={errors.reason}
              hint={tr("AttendanceView_placeholder_132", "Enter business reason or emergency justification...")} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
