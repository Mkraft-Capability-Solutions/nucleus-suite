"use client";

import { useState, type FormEvent } from "react";
import { BadgeCheck, CircleX, Plane, Receipt } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, KitDialog, Pill, type Fact, type FootStatusValue } from "@/components/ui/dialog-kit";
import { majorToMinor, minorToMajor, subtractMinor } from "@/lib/travel-expense/money";
import { currentPeriod, formatMoney, formatPeriod, useSubmitKey, type Translate } from "./payroll-client";
import { usePayrollT } from "./PayrollParts";
import { deskSend } from "./travel-expense-client";
import { deskActionIntent, deskActionLabel, TE } from "./travel-expense-labels";
import type { ActionTarget, Notify } from "./DeskParts";

const REASON_ACTIONS = new Set(["return", "reject"]);
const REFERENCE_ACTIONS = new Set(["disburseAdvance", "reimburse"]);
const TITLE_ID = "desk-action-title";

function needsPeriod(action: string, target: ActionTarget): boolean {
  return action === "schedulePayroll" || (action === "settle" && (target.settlement?.advancePaidMinor ?? 0) > 0);
}

function settlementText(t: Translate, target: ActionTarget, locale: string): string {
  const advance = target.settlement?.advancePaidMinor ?? 0;
  const passed = target.settlement?.passedMinor ?? 0;
  const money = (minor: number) => formatMoney(minor, target.currency, locale);
  if (passed > advance) return t(`${TE}.text_settle_payable`, "Advance {advance} against passed claims {passed}: {net} is still owed to the employee through their claims; the advance is recovered in payroll.", { advance: money(advance), passed: money(passed), net: money(subtractMinor(passed, advance)) });
  if (passed < advance) return t(`${TE}.text_settle_recoverable`, "Advance {advance} against passed claims {passed}: the employee owes {net}; the advance is recovered in payroll.", { advance: money(advance), passed: money(passed), net: money(subtractMinor(advance, passed)) });
  return t(`${TE}.text_settle_nil`, "Advance {advance} equals passed claims {passed}: nothing further is owed either way.", { advance: money(advance), passed: money(passed) });
}

/** One transition on a trip or claim (approve, return, reject, pass, disburse, settle, schedule): a review side panel. */
export function DeskActionDialog({ action, target, onClose, onDone, notify }: { action: string; target: ActionTarget; onClose: () => void; onDone: () => void; notify: Notify }) {
  const { t, locale } = usePayrollT();
  const [reason, setReason] = useState("");
  const [reference, setReference] = useState("");
  const [period, setPeriod] = useState(currentPeriod());
  const [passed, setPassed] = useState(target.totalMinor !== undefined ? minorToMajor(target.totalMinor, target.currency) : "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submitKey = useSubmitKey();
  const label = deskActionLabel(t, action);
  const title = t(`${TE}.text_action_title`, "{action}: {title}", { action: label, title: target.title });
  const showPassed = action === "financeApprove" && target.kind === "claim";
  const intent = deskActionIntent(action);
  const danger = intent === "danger";
  const close = () => { if (!pending) onClose(); };
  const money = (minor: number) => formatMoney(minor, target.currency, locale);
  const passedMinor = showPassed ? majorToMinor(passed, target.currency) : null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const next: Record<string, string> = {};
    if (REASON_ACTIONS.has(action) && reason.trim().length < 3) next.reason = t(`${TE}.text_err_reason`, "Give a reason of at least 3 characters.");
    if (REFERENCE_ACTIONS.has(action) && reference.trim().length < 3) next.paymentReference = t(`${TE}.text_err_reference`, "Enter the payment reference (at least 3 characters).");
    if (needsPeriod(action, target) && !/^\d{4}-\d{2}$/.test(period)) next.period = t(`${TE}.text_err_period`, "Choose a payroll month.");
    if (showPassed && (passedMinor === null || passedMinor > (target.totalMinor ?? 0))) next.approvedAmount = t(`${TE}.text_err_passed`, "Enter an amount no higher than the claimed total.");
    setErrors(next);
    const first = ["approvedAmount", "paymentReference", "period", "reason"].find((key) => next[key]);
    if (first) {
      document.getElementById({ approvedAmount: "desk-passed", paymentReference: "desk-reference", period: "desk-period", reason: "desk-reason" }[first] ?? "")?.focus();
      return;
    }
    const body: Record<string, unknown> = {};
    if (reason.trim()) body.reason = reason.trim();
    if (REFERENCE_ACTIONS.has(action)) body.paymentReference = reference.trim();
    if (needsPeriod(action, target)) body.period = period;
    if (showPassed && passedMinor !== null) body.approvedAmountMinor = passedMinor;
    const base = target.kind === "travel" ? "/api/v1/travel-expense/travel" : "/api/v1/travel-expense/claims";
    setPending(true);
    setServerError(null);
    const result = await deskSend(`${base}/${encodeURIComponent(target.id)}/${encodeURIComponent(action)}`, body, {
      key: submitKey.key(JSON.stringify({ action, id: target.id, body })), version: target.version,
      fallbackError: t(`${TE}.text_action_failed`, "The action could not be completed. Refresh and try again."),
    });
    setPending(false);
    if (!result.ok) {
      setServerError(result.message);
      notify(title, result.message, "error");
      return;
    }
    submitKey.reset();
    notify(title, t(`${TE}.text_action_done`, "{action} recorded.", { action: label }), "success");
    onDone();
    onClose();
  };

  const facts: Fact[] = [
    { id: "record", label: target.kind === "travel" ? t(`${TE}.text_kind_travel`, "Travel request") : t(`${TE}.text_kind_claim`, "Expense claim"), value: target.title },
    { id: "currency", label: t(`${TE}.text_currency`, "Currency"), value: target.currency },
    ...(target.totalMinor !== undefined ? [{ id: "total", label: t(`${TE}.text_claimed_total`, "Claimed total"), value: money(target.totalMinor) }] : []),
    ...(showPassed && passedMinor !== null && target.totalMinor !== undefined && passedMinor < target.totalMinor
      ? [{ id: "cut", label: t(`${TE}.text_disallowed`, "Disallowed"), value: money(subtractMinor(target.totalMinor, passedMinor)), tone: "warn" as const }] : []),
    ...(target.settlement ? [
      { id: "advance", label: t(`${TE}.text_advance_paid`, "Advance paid"), value: money(target.settlement.advancePaidMinor) },
      { id: "passed", label: t(`${TE}.text_claims_passed`, "Claims passed"), value: money(target.settlement.passedMinor) },
    ] : []),
  ];

  const status: FootStatusValue = serverError ? { tone: "failed", text: serverError }
    : REASON_ACTIONS.has(action) && reason.trim().length < 3 ? { tone: "idle", text: t(`${TE}.text_foot_reason`, "Give a reason; it is shown to the requester.") }
      : REFERENCE_ACTIONS.has(action) && reference.trim().length < 3 ? { tone: "idle", text: t(`${TE}.text_foot_reference`, "Enter the payment reference to record the payment.") }
        : { tone: danger ? "warn" : "ready", text: needsPeriod(action, target) && /^\d{4}-\d{2}$/.test(period)
          ? t(`${TE}.text_foot_period`, "{action} with payroll month {period}.", { action: label, period: formatPeriod(period, locale) ?? period })
          : t(`${TE}.text_foot_action`, "{action} will be recorded on {title}.", { action: label, title: target.title }) };

  return (
    <KitDialog archetype="review" open onClose={close} labelledBy={TITLE_ID} busy={pending}>
      <DialogFrame titleId={TITLE_ID} icon={target.kind === "travel" ? Plane : Receipt} tone={danger ? "danger" : intent === "success" ? "ok" : "info"}
        title={title} subtitle={target.kind === "travel" ? t(`${TE}.text_kind_travel`, "Travel request") : t(`${TE}.text_kind_claim`, "Expense claim")}
        headerExtra={<Pill tone={danger ? "danger" : "info"}>{label}</Pill>}
        onSubmit={(event) => void submit(event)} onClose={close} closeDisabled={pending} closeLabel={t(`${TE}.text_close`, "Close")} status={status}
        actions={<>
          <DialogButton onClick={close} disabled={pending}>{t(`${TE}.text_back`, "Back")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent={intent ?? "primary"} busy={pending} icon={danger ? CircleX : BadgeCheck}>{pending ? t(`${TE}.text_working`, "Working…") : label}</DialogButton>
        </>}>
        <DialogBody>
          <DialogSection id="desk-action-what" step={1} done title={t(`${TE}.text_section_record`, "What you are acting on")}>
            <FactList items={facts} />
            {action === "settle" && <Callout tone="info">{settlementText(t, target, locale)}</Callout>}
            {action === "schedulePayroll" && <Callout tone="info">{t(`${TE}.text_schedule_note`, "The passed amount is added to the employee's payroll inputs for the chosen month as a reimbursement earning.")}</Callout>}
          </DialogSection>
          {(showPassed || REFERENCE_ACTIONS.has(action) || needsPeriod(action, target)) && (
            <DialogSection id="desk-action-detail" step={2} done={Object.keys(errors).length === 0} title={t(`${TE}.text_section_details`, "Details")}>
              {showPassed && (
                <FilledField id="desk-passed" inputMode="decimal" required label={t(`${TE}.text_passed_amount`, "Amount passed ({currency})", { currency: target.currency })} value={passed}
                  onChange={(event) => setPassed(event.target.value)} error={errors.approvedAmount} disabled={pending}
                  hint={t(`${TE}.text_passed_hint`, "Claimed {total}. Finance may pass less, never more.", { total: money(target.totalMinor ?? 0) })} />
              )}
              {REFERENCE_ACTIONS.has(action) && (
                <FilledField id="desk-reference" required label={t(`${TE}.text_payment_reference`, "Payment reference")} value={reference} onChange={(event) => setReference(event.target.value)} error={errors.paymentReference} disabled={pending} maxLength={120} />
              )}
              {needsPeriod(action, target) && (
                <FilledField id="desk-period" type="month" required label={t(`${TE}.text_payroll_month`, "Payroll month")} value={period} onChange={(event) => setPeriod(event.target.value)} error={errors.period} disabled={pending} />
              )}
            </DialogSection>
          )}
          <DialogSection id="desk-action-note" step={showPassed || REFERENCE_ACTIONS.has(action) || needsPeriod(action, target) ? 3 : 2} done={reason.trim().length >= 3} grow
            title={REASON_ACTIONS.has(action) ? t(`${TE}.text_reason`, "Reason") : t(`${TE}.text_comment_optional`, "Comment (optional)")}>
            <FilledField as="textarea" id="desk-reason" required={REASON_ACTIONS.has(action)} rows={4} maxLength={1000}
              label={REASON_ACTIONS.has(action) ? t(`${TE}.text_reason`, "Reason") : t(`${TE}.text_comment_optional`, "Comment (optional)")}
              value={reason} onChange={(event) => setReason(event.target.value)} error={errors.reason} disabled={pending} />
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
