"use client";

import { useRef, useState, type FormEvent } from "react";
import { Moon, RefreshCw, Sliders, Sun } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  CheckList, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, EmptyState, FactList, Hint, InlineError, KitDialog, PersonChip, SkeletonStack,
  SummaryHeadline, type CheckItem, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { errorFields, errorMessage, newIdempotencyKey, sendJson, todayIso, type LedgerRow, type ShiftOption } from "./attendanceApi";
import popup from "./AttendancePopups.module.css";
import { useResource } from "./useResource";
import { formatDate, type Tr } from "./useAttendanceText";

type Notify = (title: string, message: string, tone: "success" | "error" | "info") => void;
type Field = "shiftCode" | "effectiveDate" | "reason";
const FIELD_ORDER: ReadonlyArray<Field> = ["shiftCode", "effectiveDate", "reason"];
const FIELD_ID: Record<Field, string> = { shiftCode: "shift-code", effectiveDate: "shift-date", reason: "shift-reason" };
const REASON_MIN = 5;
const REASON_MAX = 500;

function hours(option: ShiftOption | undefined): string | null {
  return option?.startsAt && option.endsAt ? `${option.startsAt} – ${option.endsAt}` : null;
}

/** Assigns a shift from the tenant's shift master (GET /api/v1/shifts) via POST /api/v1/shifts/assignments (form popup). */
export default function ShiftOverrideModal({ tr, locale, row, onClose, onSaved, notify }: {
  tr: Tr;
  locale: string;
  row: LedgerRow;
  onClose: () => void;
  onSaved: () => void;
  notify: Notify;
}) {
  const { state: shifts, reload } = useResource<ShiftOption[]>("/api/v1/shifts", tr("text_shifts_failed", "The shift master could not be loaded."));
  const current = (row.shift_applied ?? row.shift_assigned ?? "").toUpperCase();
  const [shiftCode, setShiftCode] = useState(current);
  const [effectiveDate, setEffectiveDate] = useState(row.date ?? todayIso());
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Partial<Record<Field, string>>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);
  const options = shifts.status === "ready" ? shifts.data : [];
  const missing = tr("text_not_available", "Not available");
  const name = row.employee_name ?? row.employee_code ?? missing;
  const chosen = options.find((option) => option.code.toUpperCase() === shiftCode);
  const currentOption = options.find((option) => option.code.toUpperCase() === current);

  const live: Partial<Record<Field, string>> = {};
  if (!chosen) live.shiftCode = tr("text_err_shift", "Choose a shift from the shift master.");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) live.effectiveDate = tr("text_err_date", "Choose a date.");
  if (reason.trim().length < REASON_MIN || reason.trim().length > REASON_MAX) live.reason = tr("text_err_reason_5", "Give a reason of 5 to 500 characters.");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || options.length === 0) return;
    setErrors(live);
    const first = FIELD_ORDER.find((field) => live[field]);
    if (first) {
      document.getElementById(FIELD_ID[first])?.focus();
      return;
    }
    keyRef.current ??= newIdempotencyKey();
    setBusy(true);
    setServerError(null);
    try {
      await sendJson("/api/v1/shifts/assignments", { employeeId: row.employee_id, shiftCode, effectiveDate, reason: reason.trim() }, keyRef.current, tr("text_shift_failed", "The shift could not be assigned."));
      keyRef.current = null;
      notify(tr("text_shift_saved_title", "Shift assigned"), tr("text_shift_saved", "{name} is on shift {shift} from {date}.", { name, shift: shiftCode, date: formatDate(locale, effectiveDate) ?? effectiveDate }), "success");
      onSaved();
      onClose();
    } catch (error) {
      setErrors(errorFields(error));
      setServerError(errorMessage(error, tr("text_shift_failed", "The shift could not be assigned.")));
    } finally {
      setBusy(false);
    }
  };

  const reset = () => { keyRef.current = null; };
  const checks: CheckItem[] = [];
  if (chosen && chosen.code.toUpperCase() === current) checks.push({ id: "same", severity: "warn", text: tr("text_shift_check_same", "This is already the shift on this day.") });
  if (chosen?.crossesMidnight) checks.push({ id: "night", severity: "info", text: tr("text_shift_check_night", "This shift crosses midnight; its punches are paired across the two calendar days.") });
  checks.push(live.reason ? { id: "reason", severity: "block", text: tr("text_err_reason_5", "Give a reason of 5 to 500 characters.") } : { id: "reason", severity: "ok", text: tr("text_shift_check_reason", "The reason is recorded with the assignment.") });

  const status: FootStatusValue = serverError
    ? { tone: "failed", text: serverError }
    : shifts.status !== "ready" ? { tone: "loading", text: tr("text_loading", "Loading…") }
      : options.length === 0 ? { tone: "block", text: tr("text_no_shifts", "No shifts are defined in the shift master yet, so a shift cannot be assigned.") }
        : Object.keys(live).length > 0 ? { tone: "idle", text: tr("text_shift_foot_idle", "Choose the shift, the date it starts and the reason.") }
          : { tone: "ready", text: tr("text_shift_foot_ready", "Applying puts {name} on {shift} from {date}.", { name, shift: chosen?.name ?? shiftCode, date: formatDate(locale, effectiveDate) ?? effectiveDate }) };

  return (
    <KitDialog archetype="form" open onClose={onClose} busy={busy} labelledBy="shift-override-title">
      <DialogFrame titleId="shift-override-title" title={tr("text_manual_shift_override", "Manual Shift Override")}
        subtitle={tr("text_shift_context", "Date {date} · Current shift {shift}", { date: formatDate(locale, row.date) ?? missing, shift: current || missing })}
        icon={Sliders} tone="warn" onSubmit={(event) => void submit(event)} onClose={onClose} closeLabel={tr("text_close", "Close")} closeDisabled={busy}
        headerExtra={<PersonChip label={tr("text_employee_label", "Employee:")} name={name} meta={[row.employee_code, row.designation]} locale={locale} />}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{tr("text_cancel", "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="warning" busy={busy} disabled={options.length === 0}>{busy ? tr("text_saving", "Saving…") : tr("text_apply_shift_override", "Apply Shift Override")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={tr("text_shift_summary", "Shift change summary")} aside={(
          <>
            <SummaryHeadline eyebrow={tr("text_shift_new", "New shift")} value={chosen?.name ?? chosen?.code ?? tr("text_shift_none_chosen", "Not chosen yet")} caption={hours(chosen) ?? undefined} />
            <FactList label={tr("text_shift_summary", "Shift change summary")} items={[
              { id: "current", label: tr("text_shift_current", "Current shift"), value: currentOption ? `${currentOption.name ?? currentOption.code}${hours(currentOption) ? ` · ${hours(currentOption)}` : ""}` : current || missing, tone: current ? undefined : "muted" },
              { id: "new", label: tr("text_shift_new", "New shift"), value: chosen ? `${chosen.name ?? chosen.code}${hours(chosen) ? ` · ${hours(chosen)}` : ""}` : missing, tone: chosen ? "ok" : "muted" },
              { id: "from", label: tr("text_effective_from", "Effective from"), value: formatDate(locale, effectiveDate) ?? missing },
            ]} />
            <CheckList items={checks} label={tr("text_gp_checks", "Checks")} />
          </>
        )}>
          {serverError ? <InlineError message={serverError} /> : null}
          <DialogSection id="shift-code-head" step={1} done={!live.shiftCode} title={tr("text_target_work_shift", "Target Work Shift")}>
            {shifts.status === "error" ? (
              <InlineError message={shifts.message} action={<DialogButton variant="ghost" icon={RefreshCw} onClick={reload}>{tr("text_retry", "Retry")}</DialogButton>} />
            ) : shifts.status !== "ready" ? (
              <SkeletonStack shapes={["card", "card"]} label={tr("text_loading", "Loading…")} />
            ) : options.length === 0 ? (
              <EmptyState icon={Sliders} tone="neutral" title={tr("text_no_shifts", "No shifts are defined in the shift master yet, so a shift cannot be assigned.")} />
            ) : (
              <ChoiceCards<string> name="shift-code" labelledBy="shift-code-head" firstId="shift-code" value={shiftCode} invalid={Boolean(errors.shiftCode)}
                onChange={(value) => { reset(); setShiftCode(value); }}
                options={options.map((option) => ({
                  value: option.code.toUpperCase(),
                  label: option.name ?? option.code,
                  description: hours(option) ?? undefined,
                  meta: option.crossesMidnight ? tr("text_crosses_midnight", "(crosses midnight)") : option.code,
                  icon: option.crossesMidnight ? Moon : Sun,
                  tone: option.code.toUpperCase() === current ? ("info" as const) : undefined,
                }))} />
            )}
            {errors.shiftCode ? <InlineError message={errors.shiftCode} /> : null}
          </DialogSection>
          <DialogSection id="shift-date-head" step={2} done={!live.effectiveDate} title={tr("text_effective_from", "Effective from")}>
            <DialogGrid columns={2}>
              <FilledField id="shift-date" type="date" required label={tr("text_effective_from", "Effective from")} value={effectiveDate} onChange={(event) => { reset(); setEffectiveDate(event.target.value); }} error={errors.effectiveDate} />
              <Hint>{tr("text_shift_date_hint", "The new shift applies to attendance from this date; earlier days keep their shift.")}</Hint>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="shift-reason-head" step={3} done={!live.reason} title={tr("text_reason_for_manual_override", "Reason for Manual Override")} grow>
            <FilledField as="textarea" id="shift-reason" className={popup.grow} required maxLength={REASON_MAX} label={tr("text_reason_for_manual_override", "Reason for Manual Override")} value={reason}
              onChange={(event) => { reset(); setReason(event.target.value); }} error={errors.reason}
              hint={tr("placeholder_eg_approved_shift_swap_with_supervisor_c", "e.g. Approved shift swap with supervisor consent")} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
