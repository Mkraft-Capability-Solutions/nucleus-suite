"use client";

import { useRef, useState, type FormEvent } from "react";
import { CircleCheckBig, FileMinus, MessageSquareWarning, Scale, Timer, Wallet } from "lucide-react";
import { useTranslation } from "@/context/I18nContext";
import { FilledField } from "@/components/Common/FilledField";
import {
  Callout, ChoiceCards, DialogBody, DialogButton, DialogFrame, DialogSection, InlineError, KitDialog, Pill, StatTiles,
  type Choice, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { NS, formatNumber, formatPercent, postData, type Reconciliation, type Translate } from "./api";
import { verdictLabel, verdictTone } from "./labels";
import { checkApprovedAmount, defaultApprovedText, formatMinorExact, shortfallMinor, type VarianceAction } from "./variance-math";

/**
 * CTG-02 variance disposition (review panel next to the reconciliation queue):
 * POST /api/v1/contractors/reconciliation/{id}/dispute. Client rules mirror disputeInvoiceSchema: reason 3-500 chars
 * (20+ for a query), and accept/reduce need the amount that will be paid, never above the invoiced amount. The impact
 * preview uses Decimal money maths in the invoice currency; the server re-checks and the queue refreshes only after it
 * accepts. One Idempotency-Key per submit, reused on retry and renewed when anything is edited.
 */

const REASON_MIN = 3;
const QUERY_REASON_MIN = 20;
const REASON_MAX = 500;
const TITLE_ID = "cw-variance-title";

export default function VarianceDialog({ t, record, onClose, onDone }: { t: Translate; record: Reconciliation; onClose: () => void; onDone: () => void }) {
  const { locale } = useTranslation();
  const [action, setAction] = useState<VarianceAction>("reduce");
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState(() => defaultApprovedText(record.billedHours, record.verifiedMinor, record.currency));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef<string | null>(null);
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);

  const money = (minor: number) => formatMinorExact(locale, minor, record.currency);
  const hrs = (value: number) => t(`${NS}.text_hours_value`, "{hours} hrs", { hours: formatNumber(locale, value) });
  const paysAmount = action !== "query";
  const check = checkApprovedAmount(amount, record.currency, record.billedMinor);
  const trimmed = reason.trim();
  const reasonMin = action === "query" ? QUERY_REASON_MIN : REASON_MIN;
  const edited = () => { keyRef.current = null; setServerError(null); };

  const validate = (): Record<string, string> => {
    const next: Record<string, string> = {};
    if (trimmed.length < REASON_MIN || trimmed.length > REASON_MAX) next.reason = t(`${NS}.text_err_reason`, "Give a reason of 3 to 500 characters.");
    else if (action === "query" && trimmed.length < QUERY_REASON_MIN) next.reason = t(`${NS}.text_err_query_reason`, "A query note must explain the challenge in at least 20 characters.");
    if (paysAmount) {
      if (check.problem === "invalid") next.approvedAmountMinor = t(`${NS}.text_err_amount`, "Enter the amount that will be paid.");
      else if (check.problem === "over") next.approvedAmountMinor = t(`${NS}.text_err_amount_max`, "The approved amount cannot exceed the invoice amount of {amount}.", { amount: money(record.billedMinor) });
    }
    return next;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const found = validate();
    setErrors(found);
    if (found.approvedAmountMinor) { amountRef.current?.focus(); return; }
    if (found.reason) { reasonRef.current?.focus(); return; }
    keyRef.current ??= crypto.randomUUID();
    setBusy(true);
    const body = { varianceAction: action, reason: trimmed, ...(paysAmount && check.minor !== null ? { approvedAmountMinor: check.minor } : {}) };
    const result = await postData(`/api/v1/contractors/reconciliation/${encodeURIComponent(record.id)}/dispute`, body, keyRef.current, t(`${NS}.text_settle_failed`, "The variance decision could not be recorded. Try again."));
    setBusy(false);
    if (result.status === "error") { setServerError(result.message); setErrors(result.fields); return; }
    onDone();
  };

  const options: ReadonlyArray<Choice<VarianceAction>> = [
    { value: "reduce", tone: "warn", icon: FileMinus, label: t(`${NS}.text_action_reduce`, "Reduce to verified amount (debit note)"), description: t(`${NS}.text_action_reduce_hint`, "Pays the amount you enter and records the invoice as reduced.") },
    { value: "query", tone: "danger", icon: MessageSquareWarning, label: t(`${NS}.text_action_query`, "Query the vendor (dispute)"), description: t(`${NS}.text_action_query_hint`, "Marks the invoice disputed with your note; nothing is approved for payment.") },
    { value: "accept", tone: "ok", icon: CircleCheckBig, label: t(`${NS}.text_action_accept`, "Accept the invoice as billed"), description: t(`${NS}.text_action_accept_hint`, "Records the invoice as accepted at the amount you enter.") },
  ];

  const shortfall = paysAmount && check.minor !== null && check.problem === null ? shortfallMinor(record.billedMinor, check.minor) : null;
  const status = ((): FootStatusValue => {
    if (serverError) return { tone: "failed", text: serverError };
    if (paysAmount && check.problem !== null) return { tone: "idle", text: t(`${NS}.text_foot_amount`, "Enter the amount to pay to see the outcome.") };
    if (trimmed.length < reasonMin) return { tone: "idle", text: t(`${NS}.text_foot_reason`, "Give a reason of at least {min, plural, one {# character} other {# characters}} to record the decision.", { min: reasonMin }) };
    if (action === "query") return { tone: "warn", text: t(`${NS}.text_foot_query`, "Records a dispute with {agency}; no amount is approved for payment.", { agency: record.agencyName }) };
    return { tone: "ready", text: t(`${NS}.text_foot_pay`, "Approves {amount} for payment to {agency}.", { amount: money(check.minor ?? 0), agency: record.agencyName }) };
  })();

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy={TITLE_ID} busy={busy}>
      <DialogFrame titleId={TITLE_ID} icon={Scale} tone="warn" onSubmit={(event) => void submit(event)} onClose={onClose} closeDisabled={busy}
        closeLabel={t(`${NS}.text_close`, "Close")}
        title={t(`${NS}.text_settle_title`, "Settle invoice variance · {agency}", { agency: record.agencyName })}
        subtitle={[record.site || t(`${NS}.text_no_site`, "Site not linked"), record.period].join(" · ")}
        headerExtra={<Pill tone={verdictTone(record.verdict)}>{verdictLabel(t, record.verdict)}</Pill>}
        status={status}
        actions={(
          <>
            <DialogButton onClick={onClose} disabled={busy}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent={action === "accept" ? "success" : action === "query" ? "danger" : "warning"} busy={busy}>
              {busy ? t(`${NS}.text_saving`, "Saving…") : t(`${NS}.text_record_decision`, "Record decision")}
            </DialogButton>
          </>
        )}>
        <DialogBody>
          <DialogSection id="cw-variance-facts" icon={Timer} tone="info" title={t(`${NS}.text_invoice_vs_gate`, "Invoice against the gate")}>
            <StatTiles items={[
              { id: "billed", label: t(`${NS}.text_vendor_billed`, "Vendor billed"), value: money(record.billedMinor), note: hrs(record.billedHours) },
              { id: "verified", label: t(`${NS}.text_gate_turnstile`, "Gate turnstile"), value: money(record.verifiedMinor), note: hrs(record.verifiedHours), tone: "ok" },
              { id: "variance", label: t(`${NS}.text_variance`, "Variance"), value: hrs(record.deltaHours), note: formatPercent(locale, record.variancePct), tone: record.deltaHours > 0 ? "danger" : "neutral" },
            ]} />
          </DialogSection>
          <DialogSection id="cw-variance-decision" step={1} done title={t(`${NS}.text_variance_action`, "Decision")}>
            <ChoiceCards name="varianceAction" size="sm" options={options} value={action} labelledBy="cw-variance-decision" firstId="cw-variance-action"
              onChange={(value) => { setAction(value); setErrors({}); edited(); }} />
          </DialogSection>
          {paysAmount && (
            <DialogSection id="cw-variance-amount" step={2} done={check.problem === null} title={t(`${NS}.text_amount_heading`, "Amount to pay")}>
              <FilledField id="cw-approved" ref={amountRef} required inputMode="decimal" value={amount}
                label={t(`${NS}.text_approved_amount`, "Amount to pay ({currency})", { currency: record.currency })} error={errors.approvedAmountMinor}
                hint={t(`${NS}.text_amount_hint`, "Invoiced {billed}; the gate verifies {verified}.", { billed: money(record.billedMinor), verified: money(record.verifiedMinor) })}
                onChange={(event) => { setAmount(event.target.value); edited(); }} />
              {shortfall !== null && (
                <Callout tone={shortfall > 0 ? "warn" : "ok"} icon={Wallet}>
                  {shortfall > 0
                    ? t(`${NS}.text_amount_shortfall`, "{amount} less than invoiced will not be paid.", { amount: money(shortfall) })
                    : t(`${NS}.text_amount_full`, "The invoice is paid in full.")}
                </Callout>
              )}
            </DialogSection>
          )}
          <DialogSection id="cw-variance-reason" step={paysAmount ? 3 : 2} done={trimmed.length >= reasonMin} grow title={t(`${NS}.text_reason`, "Reason")}>
            <FilledField as="textarea" id="cw-reason" ref={reasonRef} required rows={5} maxLength={REASON_MAX} value={reason}
              label={action === "query" ? t(`${NS}.text_query_note`, "Note to the vendor") : t(`${NS}.text_reason`, "Reason")} error={errors.reason}
              hint={t(`${NS}.text_reason_count`, "{count}/{max} · at least {min}", { count: reason.length, max: REASON_MAX, min: reasonMin })}
              onChange={(event) => { setReason(event.target.value); edited(); }} />
          </DialogSection>
          {serverError && <InlineError message={serverError} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
