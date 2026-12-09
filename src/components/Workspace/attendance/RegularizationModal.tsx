"use client";

import { useRef, useState, type FormEvent } from "react";
import { UserCheck } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, InlineError, KitDialog, PersonChip, type FootStatusValue } from "@/components/ui/dialog-kit";
import { useTranslation } from "@/context/I18nContext";
import { errorFields, errorMessage, newIdempotencyKey, sendJson, todayIso } from "./attendanceApi";
import popup from "./AttendancePopups.module.css";
import { REGULARIZATION_KINDS, RegularizationSummary, kindChoice, validateRegularization, type RegFields } from "./RegularizationParts";
import { formatDate, type Tr } from "./useAttendanceText";

export { REGULARIZATION_KINDS, kindLabel } from "./RegularizationParts";

type Notify = (title: string, message: string, tone: "success" | "error" | "info") => void;
type Errors = Partial<Record<keyof RegFields, string>>;

export type RegularizationTarget = { employeeId: string; employeeName: string; date: string | null };

const FIELD_ORDER: ReadonlyArray<keyof RegFields> = ["kind", "date", "claimedIn", "claimedOut", "reason"];
const FIELD_ID: Record<keyof RegFields, string> = { kind: "reg-kind", date: "reg-date", claimedIn: "reg-claimedIn", claimedOut: "reg-claimedOut", reason: "reg-reason" };
const REASON_MAX = 500;

/** Request a regularization (form popup): category as cards, the day and claimed punches, the reason, beside a live summary. */
export default function RegularizationModal({ tr, target, onClose, onSaved, notify }: {
  tr: Tr;
  target: RegularizationTarget;
  onClose: () => void;
  onSaved: () => void;
  notify: Notify;
}) {
  const { locale } = useTranslation();
  const [fields, setFields] = useState<RegFields>({ date: target.date ?? todayIso(), kind: "missing-punch", claimedIn: "", claimedOut: "", reason: "" });
  const [errors, setErrors] = useState<Errors>({});
  const [attempted, setAttempted] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);
  const live = validateRegularization(fields, todayIso(), tr);

  const set = (name: keyof RegFields, value: string) => {
    keyRef.current = null;
    setFields((current) => ({ ...current, [name]: value }));
    setErrors((current) => ({ ...current, [name]: undefined }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setAttempted(true);
    setErrors(live);
    const first = FIELD_ORDER.find((name) => live[name]);
    if (first) {
      document.getElementById(FIELD_ID[first])?.focus();
      return;
    }
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setServerError(null);
    try {
      await sendJson("/api/v1/regularizations", {
        employeeId: target.employeeId, date: fields.date, kind: fields.kind, reason: fields.reason.trim(),
        ...(fields.claimedIn ? { claimedIn: fields.claimedIn } : {}),
        ...(fields.claimedOut ? { claimedOut: fields.claimedOut } : {}),
      }, keyRef.current, tr("text_reg_failed", "The regularization could not be submitted."));
      keyRef.current = null;
      notify(tr("text_reg_submitted_title", "Regularization submitted"), tr("text_reg_submitted", "The request is waiting for the shift supervisor."), "success");
      onSaved();
      onClose();
    } catch (error) {
      setErrors((current) => ({ ...current, ...errorFields(error) }));
      setServerError(errorMessage(error, tr("text_reg_failed", "The regularization could not be submitted.")));
    } finally {
      setBusy(false);
    }
  };

  const status: FootStatusValue = serverError
    ? { tone: "failed", text: serverError }
    : attempted && Object.keys(live).length > 0
      ? { tone: "block", text: tr("text_form_fix_fields", "Fix the highlighted fields to continue.") }
      : Object.keys(live).length > 0
        ? { tone: "idle", text: tr("text_reg_foot_idle", "Choose the category and the day, add the punch times you claim and explain why.") }
        : { tone: "ready", text: tr("text_reg_foot_ready", "Submitting sends the correction for {date} to the shift supervisor first.", { date: formatDate(locale, fields.date) ?? fields.date }) };

  return (
    <KitDialog archetype="form" open onClose={onClose} busy={busy} labelledBy="regularization-title">
      <DialogFrame titleId="regularization-title" title={tr("text_request_regularization", "Request Regularization")} subtitle={tr("text_reg_subtitle", "Correct a day whose punches are missing or wrong.")}
        icon={UserCheck} onSubmit={(event) => void submit(event)} onClose={onClose} closeLabel={tr("text_close", "Close")} closeDisabled={busy}
        headerExtra={<PersonChip label={tr("text_employee_label", "Employee:")} name={target.employeeName} locale={locale} />}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{tr("text_cancel", "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy}>{busy ? tr("text_saving", "Saving…") : tr("text_submit_request", "Submit Request")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={tr("text_reg_summary", "Regularization summary")} aside={<RegularizationSummary tr={tr} locale={locale} employeeName={target.employeeName} fields={fields} errors={live} />}>
          {serverError ? <InlineError message={serverError} /> : null}
          <DialogSection id="reg-kind-head" step={1} done={!live.kind} title={tr("text_exception_category", "Exception Category")}>
            <ChoiceCards<string> name="reg-kind" labelledBy="reg-kind-head" firstId="reg-kind" value={fields.kind} invalid={Boolean(errors.kind)}
              onChange={(value) => set("kind", value)} options={REGULARIZATION_KINDS.map((kind) => kindChoice(tr, kind))} />
            {errors.kind ? <InlineError message={errors.kind} /> : null}
          </DialogSection>
          <DialogSection id="reg-when-head" step={2} done={!live.date && !live.claimedIn && !live.claimedOut} title={tr("text_reg_when", "Day and claimed punches")}>
            <DialogGrid columns={3}>
              <FilledField id="reg-date" type="date" required label={tr("text_attendance_exception_date", "Attendance Exception Date")} value={fields.date} max={todayIso()} onChange={(event) => set("date", event.target.value)} error={errors.date} />
              <FilledField id="reg-claimedIn" type="time" label={tr("text_claimed_in_optional", "Claimed in-time (optional)")} value={fields.claimedIn} onChange={(event) => set("claimedIn", event.target.value)} error={errors.claimedIn} />
              <FilledField id="reg-claimedOut" type="time" label={tr("text_claimed_out_optional", "Claimed out-time (optional)")} value={fields.claimedOut} onChange={(event) => set("claimedOut", event.target.value)} error={errors.claimedOut} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="reg-reason-head" step={3} done={!live.reason} title={tr("text_justification_reason", "Justification Reason")} grow>
            <FilledField as="textarea" id="reg-reason" className={popup.grow} required label={tr("text_justification_reason", "Justification Reason")} value={fields.reason} maxLength={REASON_MAX}
              onChange={(event) => set("reason", event.target.value)} error={errors.reason}
              hint={tr("placeholder_explain_the_circumstance_for_supervisor_", "Explain the circumstance for supervisor and time-office review...")} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
