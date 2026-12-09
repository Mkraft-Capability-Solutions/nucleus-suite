"use client";

import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { Ban, CalendarCheck2, CalendarX2, CircleCheck, CircleX, Undo2, type LucideIcon } from "lucide-react";
import { useHRMS } from "@/context/HRMSContext";
import { FilledField } from "@/components/Common/FilledField";
import {
  CheckList, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, InlineError, KitDialog, PersonChip, SummaryHeadline,
  type CheckItem, type DialogTone, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { announceLeaveChanged, formatDays, formatLeaveDate, postLeave, useLeaveResource, useLeaveT, useSubmitKey, type BalanceCard, type LeaveRequestRow } from "./leave-client";

const NS = "components.Leave.LeaveDecisionDialog";
const REASON_MIN = 3;
const REMARKS_MAX = 1000;

export type LeaveAction = "approve" | "reject" | "withdraw" | "cancel";

const TITLES: Record<LeaveAction, [string, string]> = {
  approve: ["title_approve", "Approve leave"],
  reject: ["title_reject", "Reject leave"],
  withdraw: ["title_withdraw", "Withdraw request"],
  cancel: ["title_cancel", "Cancel approved leave"],
};
const ICON: Record<LeaveAction, LucideIcon> = { approve: CalendarCheck2, reject: CalendarX2, withdraw: Undo2, cancel: Ban };
const TONE: Record<LeaveAction, DialogTone> = { approve: "ok", reject: "danger", withdraw: "warn", cancel: "danger" };

type ShowToast = (title: string, message: string, tone: string) => void;

/**
 * Decides one leave request in a side panel. Approve/reject call POST /api/v1/leave-requests/{id}/decide (the two can
 * be switched here); withdraw/cancel call .../cancel. A reason is mandatory except for approval. The panel shows who and
 * what is asked and the person's balance for the leave type (GET /api/v1/leave/balance-cards); the list changes only
 * after the server confirms.
 */
export default function LeaveDecisionDialog({ request, action: initial, onClose }: { request: LeaveRequestRow; action: LeaveAction; onClose: () => void }) {
  const { t, locale } = useLeaveT();
  const hrms = useHRMS() as { showToast?: ShowToast } | null;
  const [action, setAction] = useState<LeaveAction>(initial);
  const [remarks, setRemarks] = useState("");
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);
  const { keyFor, settle } = useSubmitKey();
  const balances = useLeaveResource<BalanceCard[]>(`/api/v1/leave/balance-cards?employeeId=${encodeURIComponent(request.employee_id)}`, t(`${NS}.text_balance_failed`, "The balance could not be loaded."));
  const decide = action === "approve" || action === "reject";
  const reasonRequired = action !== "approve";
  const invalid = reasonRequired && remarks.trim().length < REASON_MIN;
  const title = t(`${NS}.${TITLES[action][0]}`, TITLES[action][1]);
  const typeName = request.leave_type_name ?? request.leave_type;
  const days = formatDays(request.requested_days, locale);
  const balance = balances.state.status === "ready" ? balances.state.data.find((row) => row.leaveType === request.leave_type) ?? null : null;

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (invalid) {
      document.getElementById("leave-decision-remarks")?.focus();
      return;
    }
    if (lock.current) return;
    const url = `/api/v1/leave-requests/${encodeURIComponent(request.id)}/${decide ? "decide" : "cancel"}`;
    const body = decide ? { approve: action === "approve", ...(remarks.trim() ? { comment: remarks.trim() } : {}) } : { reason: remarks.trim() };
    lock.current = true;
    setBusy(true);
    setMessage("");
    const result = await postLeave(url, body, keyFor({ url, body }), t(`${NS}.text_failure`, "The action could not be recorded."));
    lock.current = false;
    setBusy(false);
    if (!result.ok) {
      setMessage(result.message);
      return;
    }
    settle();
    hrms?.showToast?.(title, t(`${NS}.toast_recorded`, "Recorded."), "success");
    announceLeaveChanged();
    onClose();
  };

  const checks: CheckItem[] = [];
  if (balances.state.status === "error") checks.push({ id: "balance", severity: "warn", text: balances.state.message });
  if (action === "approve" && balance && balance.available < 0) checks.push({ id: "negative", severity: "warn", text: t(`${NS}.check_negative`, "The balance is already below zero.") });
  if (reasonRequired) checks.push({ id: "reason", severity: invalid ? "info" : "ok", text: t(`${NS}.check_reason`, "A reason of at least {min} characters is recorded in the audit trail.", { min: REASON_MIN }) });

  const status: FootStatusValue = message ? { tone: "failed", text: message }
    : invalid && touched ? { tone: "block", text: t(`${NS}.text_reason_required`, "A reason of at least 3 characters is required.") }
      : { tone: action === "approve" ? "ready" : "warn", text: t(`${NS}.foot_${action}`, FOOT_FALLBACK[action], { days, type: typeName }) };

  const remarksLabel = reasonRequired ? t(`${NS}.label_remarks`, "Remarks") : <>{t(`${NS}.label_remarks`, "Remarks")} <span>{t(`${NS}.text_optional`, "(optional)")}</span></>;

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="leave-decision-title" busy={busy}>
      <DialogFrame titleId="leave-decision-title" title={title} subtitle={t(`${NS}.subtitle`, "Every decision is recorded with its reason.")} icon={ICON[action]} tone={TONE[action]}
        onClose={onClose} closeLabel={t(`${NS}.aria_close`, "Close")} closeDisabled={busy} onSubmit={submit} status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.button_back`, "Back")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent={action === "approve" ? "success" : "danger"} busy={busy}>
              {busy ? t(`${NS}.button_saving`, "Saving…") : title}
            </DialogButton>
          </>
        )}>
        <DialogBody>
          <PersonChip label={t(`${NS}.label_employee`, "Employee")} name={request.employee_name ?? request.employee_code} meta={[request.employee_code, request.department]} locale={locale} />
          <SummaryHeadline eyebrow={typeName} value={days} unit={t(`${NS}.unit_days`, "{count, plural, one {day} other {days}}", { count: request.requested_days })}
            caption={`${formatLeaveDate(request.starts_on, locale)} – ${formatLeaveDate(request.ends_on, locale)}`} />
          <FactList label={t(`${NS}.facts_label`, "Request details")} items={[
            ...(request.half_day_session ? [{ id: "half", label: t(`${NS}.fact_session`, "Half day"), value: request.half_day_session }] : []),
            { id: "reason", label: t(`${NS}.fact_reason`, "Reason"), value: request.reason || t(`${NS}.text_none`, "None given"), tone: request.reason ? undefined : "muted" as const },
            ...(request.contact ? [{ id: "contact", label: t(`${NS}.fact_contact`, "Contact while away"), value: request.contact }] : []),
            {
              id: "balance", label: t(`${NS}.fact_balance`, "Available {type}", { type: typeName }),
              value: balances.state.status === "loading" ? t(`${NS}.text_loading`, "Loading…") : balance ? formatDays(balance.available, locale) : t(`${NS}.text_not_available`, "Not available"),
              tone: balance && balance.available < 0 ? "danger" as const : undefined,
            },
          ]} />
          {decide && (
            <DialogSection id="leave-decision-choice" step={1} done title={t(`${NS}.heading_decision`, "Decision")}>
              <ChoiceCards<"approve" | "reject"> name="leave-decision" size="sm" labelledBy="leave-decision-choice" value={action as "approve" | "reject"}
                onChange={(next) => { setAction(next); setMessage(""); }}
                options={[
                  { value: "approve", label: t(`${NS}.title_approve`, "Approve leave"), icon: CircleCheck, tone: "ok" },
                  { value: "reject", label: t(`${NS}.title_reject`, "Reject leave"), icon: CircleX, tone: "danger" },
                ]} />
            </DialogSection>
          )}
          <DialogSection id="leave-decision-remarks-head" step={decide ? 2 : 1} done={!invalid && remarks.trim() !== ""} title={t(`${NS}.label_remarks`, "Remarks")} grow>
            <FilledField as="textarea" id="leave-decision-remarks" maxLength={REMARKS_MAX} required={reasonRequired} rows={4} value={remarks} onChange={(event) => setRemarks(event.target.value)}
              label={remarksLabel} hint={t(`${NS}.text_count`, "{count}/{max}", { count: remarks.length, max: REMARKS_MAX })}
              error={touched && invalid ? t(`${NS}.text_reason_required`, "A reason of at least 3 characters is required.") : undefined} />
          </DialogSection>
          {checks.length > 0 && <CheckList label={t(`${NS}.checks_label`, "Checks")} items={checks} />}
          {message && <InlineError message={message} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

const FOOT_FALLBACK: Record<LeaveAction, string> = {
  approve: "Approving debits {days} day(s) of {type} on final approval.",
  reject: "Rejecting releases the {days} day(s) of {type} held for this request.",
  withdraw: "Withdrawing releases the {days} day(s) of {type} held for this request.",
  cancel: "Cancelling returns the {days} day(s) of {type} to the balance.",
};
