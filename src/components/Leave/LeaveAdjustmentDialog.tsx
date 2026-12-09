"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { Minus, Plus, Scale } from "lucide-react";
import { useHRMS } from "@/context/HRMSContext";
import { FilledField } from "@/components/Common/FilledField";
import {
  CheckList, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, FactList, InlineError, KitDialog, NumberStepper, PersonChip,
  Segmented, SkeletonStack, SummaryHeadline, type CheckItem, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { signedDays, type AdjustmentDirection } from "./leave-popup-helpers";

export { signedDays };
import { announceLeaveChanged, formatDays, postLeave, useLeaveResource, useLeaveT, useSubmitKey, type BalanceCard, type LeaveEmployee } from "./leave-client";

const NS = "components.Leave.LeaveAdjustmentDialog";
const MAX_DAYS = 366;
const REASON_MIN = 3;
const REASON_MAX = 1000;
/** A tenant leave type as GET /api/v1/leave-types returns it. */
type LeaveTypeRow = { id: string; attributes: { code?: string; name?: string; active?: boolean } | null };
type Direction = AdjustmentDirection;
type ShowToast = (title: string, message: string, tone: string) => void;

/** HR balance adjustment: POST /api/v1/leave-balances/adjustments (ledger entry with reason, never below zero). */
export default function LeaveAdjustmentDialog({ employee, typeNames, onClose }: { employee: LeaveEmployee | null; typeNames: Record<string, string>; onClose: () => void }) {
  const { t, locale } = useLeaveT();
  const hrms = useHRMS() as { showToast?: ShowToast } | null;
  const [leaveType, setLeaveType] = useState("");
  const [direction, setDirection] = useState<Direction>("credit");
  const [magnitude, setMagnitude] = useState("");
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const none = t(`${NS}.text_none`, "—");
  const { keyFor, settle } = useSubmitKey();
  const types = useLeaveResource<LeaveTypeRow[]>("/api/v1/leave-types", t(`${NS}.types_failed`, "Leave types could not be loaded."));
  const balances = useLeaveResource<BalanceCard[]>(employee ? `/api/v1/leave/balance-cards?employeeId=${encodeURIComponent(employee.id)}` : null, t(`${NS}.balance_failed`, "Balances could not be loaded."));
  const cards = balances.state.status === "ready" ? balances.state.data : [];
  const typeOptions = types.state.status === "ready"
    ? types.state.data.flatMap((row) => {
        const code = row.attributes?.code;
        if (!code || row.attributes?.active === false) return [];
        return [{ code, name: typeNames[code] ?? row.attributes?.name ?? code }];
      })
    : [];
  const value = signedDays(direction, magnitude);
  const before = cards.find((card) => card.leaveType === leaveType)?.available ?? null;
  const after = before !== null && Number.isFinite(value) ? before + value : null;
  const typeName = typeOptions.find((option) => option.code === leaveType)?.name ?? "";
  const errors = {
    leaveType: leaveType ? "" : t(`${NS}.type_required`, "Choose a leave type."),
    days: !Number.isFinite(value) || value === 0
      ? t(`${NS}.days_required`, "Enter a non-zero number of days (negative to deduct).")
      : Math.abs(value) > MAX_DAYS || Math.round(value * 2) !== value * 2 ? t(`${NS}.days_step`, "Use half-day steps up to 366 days.") : "",
    reason: reason.trim().length < REASON_MIN ? t(`${NS}.reason_required`, "A reason of at least 3 characters is required.") : "",
  };
  const belowZero = after !== null && after < 0;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    const first = (Object.keys(errors) as Array<keyof typeof errors>).find((key) => errors[key]);
    if (first) {
      document.getElementById(`leave-adjust-${first}`)?.focus();
      return;
    }
    if (!employee || lock.current || belowZero) return;
    const body = { employeeId: employee.id, leaveType, days: value, reason: reason.trim() };
    lock.current = true;
    setBusy(true);
    setMessage("");
    const result = await postLeave("/api/v1/leave-balances/adjustments", body, keyFor(body), t(`${NS}.text_failure`, "The adjustment could not be saved."));
    lock.current = false;
    setBusy(false);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    settle();
    hrms?.showToast?.(t(`${NS}.toast_title`, "Balance adjusted"), t(`${NS}.toast_body`, "The ledger entry was recorded."), "success");
    announceLeaveChanged();
    onClose();
  };

  const checks: CheckItem[] = [
    { id: "zero", severity: belowZero ? "block" : "ok", text: t(`${NS}.check_zero`, "A balance never goes below zero.") },
    { id: "step", severity: errors.days && magnitude ? "warn" : "ok", text: t(`${NS}.days_step`, "Use half-day steps up to 366 days.") },
    { id: "ledger", severity: "info", text: t(`${NS}.check_ledger`, "The adjustment is a ledger entry with your reason; it is never overwritten.") },
  ];
  const status: FootStatusValue = message ? { tone: "failed", text: message }
    : !employee ? { tone: "block", text: t(`${NS}.foot_no_employee`, "Choose an employee first.") }
      : belowZero ? { tone: "block", text: t(`${NS}.foot_below_zero`, "This would take the balance below zero.") }
        : leaveType && Number.isFinite(value) && value !== 0
          ? { tone: "ready", text: t(`${NS}.foot_ready`, "{direction, select, credit {Credits} other {Deducts}} {days} day(s) of {type} for {name}.", { direction, days: formatDays(Math.abs(value), locale), type: typeName, name: employee.name }) }
          : { tone: "idle", text: t(`${NS}.foot_idle`, "Choose a leave type and the days to see the new balance.") };

  return (
    <KitDialog archetype="form" open onClose={onClose} labelledBy="leave-adjust-title" busy={busy}>
      <DialogFrame titleId="leave-adjust-title" title={t(`${NS}.text_title`, "Adjust leave balance")} subtitle={t(`${NS}.subtitle`, "Credit or deduct days with a reason for the audit trail.")}
        icon={Scale} onClose={onClose} closeLabel={t(`${NS}.aria_close`, "Close")} closeDisabled={busy} onSubmit={submit} status={status}
        headerExtra={<PersonChip label={t(`${NS}.label_employee`, "Employee")} name={employee?.name ?? null} meta={[employee?.employeeCode, employee?.department]} locale={locale} missingText={t(`${NS}.foot_no_employee`, "Choose an employee first.")} />}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.button_cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" busy={busy} disabled={!employee || belowZero}>{busy ? t(`${NS}.button_saving`, "Saving…") : t(`${NS}.button_save`, "Record adjustment")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t(`${NS}.summary`, "Adjustment summary")} aside={(
          <>
            <SummaryHeadline eyebrow={t(`${NS}.after_label`, "Balance after")} value={after === null ? none : formatDays(after, locale)} unit={typeName}
              caption={before === null ? t(`${NS}.before_unknown`, "Choose a leave type to see the current balance.") : t(`${NS}.before_value`, "Now {days}", { days: formatDays(before, locale) })} />
            <FactList items={[
              { id: "before", label: t(`${NS}.before_label`, "Current balance"), value: before === null ? none : formatDays(before, locale) },
              { id: "change", label: t(`${NS}.change_label`, "Change"), value: Number.isFinite(value) ? formatDays(value, locale) : none, tone: Number.isFinite(value) ? (value < 0 ? "warn" : "ok") : "muted" },
              { id: "after", label: t(`${NS}.after_label`, "Balance after"), value: after === null ? none : formatDays(after, locale), tone: belowZero ? "danger" : undefined },
            ]} />
            {balances.state.status === "error" && <InlineError message={balances.state.message} />}
            <CheckList label={t(`${NS}.checks`, "Checks")} items={checks} />
          </>
        )}>
          {message && <InlineError message={message} />}
          <DialogSection id="leave-adjust-type-head" step={1} done={Boolean(leaveType)} title={t(`${NS}.label_type`, "Leave type")}>
            {types.state.status === "loading" ? <SkeletonStack shapes={["card", "card"]} label={t(`${NS}.types_loading`, "Loading leave types…")} />
              : types.state.status === "error" ? <InlineError message={types.state.message} action={<DialogButton variant="ghost" onClick={types.reload}>{t(`${NS}.retry`, "Retry")}</DialogButton>} />
                : typeOptions.length === 0 ? <EmptyState icon={Scale} title={t(`${NS}.types_empty`, "No leave types are configured.")} />
                  : (
                    <ChoiceCards name="leave-adjust-type" labelledBy="leave-adjust-type-head" firstId="leave-adjust-leaveType" value={leaveType} onChange={setLeaveType}
                      invalid={touched && Boolean(errors.leaveType)}
                      options={typeOptions.map((option, index) => {
                        const card = cards.find((row) => row.leaveType === option.code);
                        return { value: option.code, label: option.name, hue: ((index % 8) + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8, meta: card ? t(`${NS}.available`, "{days} available", { days: formatDays(card.available, locale) }) : undefined };
                      })} />
                  )}
            {touched && errors.leaveType && <InlineError message={errors.leaveType} />}
          </DialogSection>
          <DialogSection id="leave-adjust-days-head" step={2} done={!errors.days} title={t(`${NS}.label_days`, "Days (+ credit / − deduct)")}>
            <Segmented<Direction> name="leave-adjust-direction" legend={t(`${NS}.direction`, "Direction")} value={direction} onChange={setDirection}
              options={[{ value: "credit", label: t(`${NS}.credit`, "Credit"), icon: Plus }, { value: "deduct", label: t(`${NS}.deduct`, "Deduct"), icon: Minus }]} />
            <NumberStepper id="leave-adjust-days" value={magnitude} onChange={setMagnitude} step={0.5} min={0} max={MAX_DAYS} invalid={touched && Boolean(errors.days)}
              decrementLabel={t(`${NS}.less`, "Fewer days")} incrementLabel={t(`${NS}.more`, "More days")} />
            {touched && errors.days && <InlineError message={errors.days} />}
          </DialogSection>
          <DialogSection id="leave-adjust-reason-head" step={3} done={!errors.reason} title={t(`${NS}.label_reason`, "Reason")} grow>
            <FilledField as="textarea" id="leave-adjust-reason" required rows={4} maxLength={REASON_MAX} label={t(`${NS}.label_reason`, "Reason")} value={reason}
              hint={t(`${NS}.count`, "{count}/{max}", { count: reason.length, max: REASON_MAX })} error={touched && errors.reason ? errors.reason : undefined} onChange={(event) => setReason(event.target.value)} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
