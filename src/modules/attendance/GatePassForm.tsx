"use client";

import { useState, type FormEvent } from "react";
import { Briefcase, DoorOpen, UserRound } from "lucide-react";
import { Field, Input, Textarea } from "@/design/redesign/ui";
import {
  Callout, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, FactList, Hint, InlineError, KitDialog, Meter, Segmented, SummaryHeadline,
  type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { userErrorMessage } from "@/lib/errors/user-message";
import { requestGatePass, type SessionStrip } from "./data";
import { addMinutes, dayLabel, hm, hmZero, isoDay } from "./format";
import { useAtt } from "./i18n";
import { useNotify } from "./shared";
import { EmployeePicker, type EmployeeOption } from "./forms";

const MINUTES_PER_HOUR = 60;
/** Gate-pass lengths on offer (minutes) and the monthly allowance assumed when the API records none (src/lib/hr-rules.ts). */
const GATE_DURATIONS = [120, 240] as const;
type GateDuration = (typeof GATE_DURATIONS)[number];
const SHORT_PASS: GateDuration = GATE_DURATIONS[0];
const LONG_PASS: GateDuration = GATE_DURATIONS[1];
const DEFAULT_CEILING_MINUTES = 240;
const MIN_REASON_PASS = 4;
type PassType = "personal" | "official";

export function GatePassForm({ open, onClose, onSaved, selfId, employees, quota }: {
  open: boolean; onClose: () => void; onSaved: () => void; selfId: string | null; employees: EmployeeOption[]; quota: SessionStrip["gatePassQuota"] | undefined;
}) {
  const { t, tc, locale } = useAtt("Forms");
  const notify = useNotify();
  const today = isoDay(new Date());
  const [employeeId, setEmployeeId] = useState(selfId ?? employees[0]?.id ?? "");
  const [date, setDate] = useState(today);
  const [passType, setPassType] = useState<PassType>("personal");
  const [fromTime, setFromTime] = useState("");
  const [minutes, setMinutes] = useState<GateDuration>(SHORT_PASS);
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const toTime = fromTime ? addMinutes(fromTime, minutes) : null;
  const forSelf = employeeId === selfId;

  // The personal allowance: a monthly pass count and minutes ceiling; a long pass only as the month's single pass.
  const used = forSelf && quota ? quota.usedMinutes : null;
  const ceiling = forSelf && quota && quota.ceilingMinutes > 0 ? quota.ceilingMinutes : DEFAULT_CEILING_MINUTES;
  const warning = passType !== "personal" || used === null ? null
    : quota?.requestsRemaining === 0 ? t("warn_both_used")
      : used + minutes > ceiling ? t("warn_over", { ceiling: hm(ceiling), used: hm(used) })
        : minutes === LONG_PASS && used > 0 ? t("warn_single") : null;
  const passTypeLabel = passType === "personal" ? t("type_personal") : t("type_official");

  async function submit(event: FormEvent) {
    event.preventDefault();
    const next: Record<string, string> = {};
    if (!employeeId) next.employee = t("err_employee");
    if (!date) next.date = t("err_date_pass");
    if (!fromTime) next.fromTime = t("err_from");
    else if (!toTime) next.fromTime = t("err_midnight");
    if (reason.trim().length < MIN_REASON_PASS) next.reason = t("err_reason", { min: MIN_REASON_PASS });
    setErrors(next);
    const first = (["employee", "date", "fromTime", "reason"] as const).find((key) => next[key]);
    if (first || !toTime) {
      document.getElementById({ employee: "gp-employee", date: "gp-date", fromTime: "gp-from", reason: "gp-reason" }[first ?? "fromTime"])?.focus();
      return;
    }
    setSaving(true);
    setFailure(null);
    try {
      await requestGatePass({ employeeId, date, fromTime, toTime, passType, reason: reason.trim() });
      notify.success(t("toast_pass"), t("toast_pass_body", { type: passTypeLabel, date, from: fromTime, to: toTime }));
      onSaved();
    } catch (cause) {
      setFailure(userErrorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  const status: FootStatusValue = failure ? { tone: "failed", text: failure }
    : !fromTime || !toTime ? { tone: "idle", text: t("gp_desc") }
      : warning ? { tone: "warn", text: warning }
        : { tone: "ready", text: t("gp_foot_ready", { type: passTypeLabel, from: fromTime, to: toTime, date: dayLabel(date, locale, true) }) };

  return (
    <KitDialog archetype="form" open={open} onClose={onClose} labelledBy="gp-title" busy={saving}>
      <DialogFrame titleId="gp-title" title={t("gp_title")} subtitle={t("gp_desc")} icon={DoorOpen} onClose={onClose} closeLabel={tc("cancel")} closeDisabled={saving}
        onSubmit={(event) => void submit(event)} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={saving}>{tc("cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={saving}>{t("submit")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t("summary")} aside={(
          <>
            <SummaryHeadline eyebrow={t("duration")} value={t("hours", { count: minutes / MINUTES_PER_HOUR })} caption={toTime ? t("back_by", { time: toTime }) : undefined} />
            <FactList items={[
              { id: "type", label: t("type"), value: passTypeLabel },
              { id: "date", label: t("date"), value: date ? dayLabel(date, locale, true) : t("dash") },
              { id: "from", label: t("leaving_at"), value: fromTime || t("dash"), tone: fromTime ? undefined : "muted" },
            ]} />
            {passType === "personal" && used !== null && (
              <>
                <Meter value={(used + minutes) / ceiling} label={t("allowance")} valueText={t("month_note", { used: hmZero(used), ceiling: hm(ceiling) })} tone={used + minutes > ceiling ? "danger" : "ok"} />
                <Hint>{quota?.requestsRemaining !== null && quota?.requestsRemaining !== undefined
                  ? t("month_note_left", { used: hmZero(used), ceiling: hm(ceiling), count: quota.requestsRemaining })
                  : t("month_note", { used: hmZero(used), ceiling: hm(ceiling) })}</Hint>
              </>
            )}
            {warning && <Callout tone="warn">{warning}</Callout>}
          </>
        )}>
          {failure && <InlineError message={failure} />}
          <DialogSection id="gp-type-head" step={1} done title={t("type")}>
            <EmployeePicker id="gp-employee" value={employeeId} onChange={setEmployeeId} options={employees} selfId={selfId} />
            <ChoiceCards<PassType> name="gp-type" labelledBy="gp-type-head" value={passType} onChange={setPassType}
              options={[{ value: "personal", label: t("type_personal"), icon: UserRound, hue: 5 }, { value: "official", label: t("type_official"), icon: Briefcase, hue: 2 }]} />
          </DialogSection>
          <DialogSection id="gp-when" step={2} done={Boolean(date && toTime)} title={t("date")}>
            <DialogGrid columns={3}>
              <Field id="gp-date" label={t("date")} required error={errors.date}>
                <Input id="gp-date" type="date" min={today} value={date} onChange={(event) => setDate(event.target.value)} />
              </Field>
              <Field id="gp-from" label={t("leaving_at")} required error={errors.fromTime}>
                <Input id="gp-from" type="time" value={fromTime} onChange={(event) => setFromTime(event.target.value)} aria-invalid={Boolean(errors.fromTime)} />
              </Field>
              <Segmented<string> name="gp-duration" legend={t("duration")} value={String(minutes)} onChange={(value) => setMinutes(Number(value) as GateDuration)}
                options={GATE_DURATIONS.map((entry) => ({ value: String(entry), label: t("hours", { count: entry / MINUTES_PER_HOUR }) }))} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="gp-reason-head" step={3} done={reason.trim().length >= MIN_REASON_PASS} title={tc("reason")} grow>
            <Field id="gp-reason" label={tc("reason")} required error={errors.reason}>
              <Textarea id="gp-reason" rows={3} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} aria-invalid={Boolean(errors.reason)} />
            </Field>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
