"use client";

import { useState, type FormEvent } from "react";
import { ClipboardClock, Clock3, Coffee, Fingerprint } from "lucide-react";
import { Field, Input, Select, Textarea } from "@/design/redesign/ui";
import {
  CheckList, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, FactList, InlineError, KitDialog, SummaryHeadline,
  type CheckItem, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { userErrorMessage } from "@/lib/errors/user-message";
import { requestRegularisation, type RegularisationInput } from "./data";
import { dayLabel, hm, isoDay } from "./format";
import { useAtt } from "./i18n";
import { claimedMinutes } from "./popup-helpers";

export { claimedMinutes };
import { useNotify } from "./shared";

export { GatePassForm } from "./GatePassForm";

export type EmployeeOption = { id: string; label: string };

/** Minimum reason length. */
const MIN_REASON_CORRECTION = 5;
const REG_KINDS: ReadonlyArray<RegularisationInput["kind"]> = ["missing-punch", "shift-correct", "break-correct"];
const KIND_ICON = { "missing-punch": Fingerprint, "shift-correct": Clock3, "break-correct": Coffee } as const;
const kindKey = (kind: RegularisationInput["kind"]) => kind.replace(/-/g, "_");

/** Who the request is for: yourself, or (HR and managers) someone in your scope. */
export function EmployeePicker({ id, value, onChange, options, selfId }: { id: string; value: string; onChange: (value: string) => void; options: EmployeeOption[]; selfId: string | null }) {
  const { t } = useAtt("Forms");
  if (options.length <= 1) return null;
  return (
    <Field id={id} label={t("employee")} required>
      <Select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {options.map((option) => <option key={option.id} value={option.id}>{option.id === selfId ? t("you", { label: option.label }) : option.label}</option>)}
      </Select>
    </Field>
  );
}

export function RegularisationForm({ open, onClose, onSaved, defaultDate, defaultEmployeeId, selfId, employees }: {
  open: boolean; onClose: () => void; onSaved: () => void; defaultDate?: string | null; defaultEmployeeId?: string | null; selfId: string | null; employees: EmployeeOption[];
}) {
  const { t, tc, locale } = useAtt("Forms");
  const notify = useNotify();
  const today = isoDay(new Date());
  const [employeeId, setEmployeeId] = useState(defaultEmployeeId ?? selfId ?? employees[0]?.id ?? "");
  const [date, setDate] = useState(defaultDate ?? today);
  const [kind, setKind] = useState<RegularisationInput["kind"]>("missing-punch");
  const [claimedIn, setClaimedIn] = useState("");
  const [claimedOut, setClaimedOut] = useState("");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const span = claimedMinutes(claimedIn, claimedOut);
  const person = employees.find((option) => option.id === employeeId)?.label ?? null;
  const dateOk = Boolean(date) && date <= today;
  const timesOk = !(kind === "missing-punch" && !claimedIn && !claimedOut) && !(claimedIn && claimedOut && claimedOut <= claimedIn);
  const reasonOk = reason.trim().length >= MIN_REASON_CORRECTION;

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!employeeId) next.employee = t("err_employee");
    if (!date) next.date = t("err_date");
    else if (date > today) next.date = t("err_date_future");
    if (kind === "missing-punch" && !claimedIn && !claimedOut) next.times = t("err_times_missing");
    if (claimedIn && claimedOut && claimedOut <= claimedIn) next.times = t("err_times_order");
    if (!reasonOk) next.reason = t("err_reason", { min: MIN_REASON_CORRECTION });
    setErrors(next);
    const first = (["employee", "date", "times", "reason"] as const).find((key) => next[key]);
    if (first) {
      document.getElementById({ employee: "reg-employee", date: "reg-date", times: "reg-in", reason: "reg-reason" }[first])?.focus();
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      await requestRegularisation({ employeeId, date, kind, reason: reason.trim(), ...(claimedIn ? { claimedIn } : {}), ...(claimedOut ? { claimedOut } : {}) });
      notify.success(t("toast_correction"), t("toast_correction_body", { date }));
      onSaved();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const checks: CheckItem[] = [
    { id: "date", severity: dateOk ? "ok" : "block", text: t("err_date_future") },
    { id: "times", severity: timesOk ? "ok" : "warn", text: kind === "missing-punch" ? t("err_times_missing") : t("err_times_order") },
    { id: "reason", severity: reasonOk ? "ok" : "info", text: t("err_reason", { min: MIN_REASON_CORRECTION }) },
  ];
  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : dateOk && timesOk && reasonOk ? { tone: "ready", text: t("reg_foot_ready", { kind: t(`kind_${kindKey(kind)}`), date: dayLabel(date, locale, true) }) }
      : { tone: "idle", text: t("reg_desc") };

  return (
    <KitDialog archetype="form" open={open} onClose={onClose} labelledBy="reg-title" busy={saving}>
      <DialogFrame titleId="reg-title" title={t("reg_title")} subtitle={t("reg_desc")} icon={ClipboardClock} onClose={onClose} closeLabel={tc("cancel")} closeDisabled={saving}
        onSubmit={(event) => void submit(event)} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={saving}>{tc("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={saving}>{t("submit")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t("summary")} aside={(
          <>
            <SummaryHeadline eyebrow={t("claimed_span")} value={span === null ? t("dash") : hm(span)} caption={dateOk ? dayLabel(date, locale, true) : undefined} />
            <FactList items={[
              ...(person ? [{ id: "who", label: t("employee"), value: person }] : []),
              { id: "kind", label: t("what_correct"), value: t(`kind_${kindKey(kind)}`) },
              { id: "in", label: t("time_in"), value: claimedIn || t("dash"), tone: claimedIn ? undefined : "muted" },
              { id: "out", label: t("time_out"), value: claimedOut || t("dash"), tone: claimedOut ? undefined : "muted" },
            ]} />
            <CheckList label={t("checks")} items={checks} />
          </>
        )}>
          {failure && <InlineError message={failure} />}
          <DialogSection id="reg-when" step={1} done={dateOk} title={t("date")}>
            <DialogGrid>
              <EmployeePicker id="reg-employee" value={employeeId} onChange={setEmployeeId} options={employees} selfId={selfId} />
              <Field id="reg-date" label={t("date")} required error={errors.date}>
                <Input id="reg-date" type="date" max={today} value={date} onChange={(event) => setDate(event.target.value)} aria-invalid={Boolean(errors.date)} />
              </Field>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="reg-kind-head" step={2} done title={t("what_correct")} description={t(`hint_${kindKey(kind)}`)}>
            <ChoiceCards<RegularisationInput["kind"]> name="reg-kind" labelledBy="reg-kind-head" value={kind} onChange={setKind}
              options={REG_KINDS.map((entry, index) => ({ value: entry, label: t(`kind_${kindKey(entry)}`), icon: KIND_ICON[entry], hue: (index + 2) as 2 | 3 | 4 }))} />
          </DialogSection>
          <DialogSection id="reg-times" step={3} done={timesOk && Boolean(claimedIn || claimedOut)} title={t("claimed_times")}>
            <DialogGrid>
              <Field id="reg-in" label={t("time_in")} error={errors.times}>
                <Input id="reg-in" type="time" value={claimedIn} onChange={(event) => setClaimedIn(event.target.value)} />
              </Field>
              <Field id="reg-out" label={t("time_out")}>
                <Input id="reg-out" type="time" value={claimedOut} onChange={(event) => setClaimedOut(event.target.value)} />
              </Field>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="reg-reason-head" step={4} done={reasonOk} title={tc("reason")} grow>
            <Field id="reg-reason" label={tc("reason")} required error={errors.reason} hint={t("reg_reason_hint")}>
              <Textarea id="reg-reason" rows={3} maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)} aria-invalid={Boolean(errors.reason)} />
            </Field>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
