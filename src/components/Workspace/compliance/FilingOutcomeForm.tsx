"use client";

import { useState, type FormEvent } from "react";
import { FileCheck2, FileText, Send } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import {
  Callout, CheckList, DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, FactList, KitDialog, OptionalMark, Pill, SummaryHeadline, type CheckItem, type FootStatusValue,
} from "@/components/ui/dialog-kit";
import { NS, fieldErrors, formatMoney, todayIso, useSubmit, useT, type Problem } from "./api";
import { currencyExponent, daysBetween, isIsoDate, majorInputToMinor } from "./dialog-math";
import { bandTone, filingFacts, filingStatusLabel } from "./filing-view";
import type { FilingRow } from "./types";
import local from "./ComplianceDialogs.module.css";

const LATE_REASON_MIN = 20;
const REF_MAX = 160;
const AUTHORITY_MAX = 200;
const NOTE_MAX = 1000;

/** Records what was filed with the authority for one filing: POST /api/v1/statutory-register (Idempotency-Key per payload). */
export function FilingOutcomeForm({ filing, disclaimer, currency: initialCurrency, onClose, onDone }: {
  filing: FilingRow; disclaimer: string; currency: string; onClose: () => void; onDone: (message: string) => void;
}) {
  const { t, locale } = useT();
  const today = todayIso();
  const [form, setForm] = useState({ filedOn: today, acknowledgementNumber: "", amount: "", currency: initialCurrency, challanReference: "", authority: "", lateFilingReason: "" });
  const [problem, setProblem] = useState<Problem | null>(null);
  const { submit, pending } = useSubmit();
  const errors = fieldErrors(problem);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => { setForm((f) => ({ ...f, [key]: e.target.value })); setProblem(null); };
  const currencyValid = currencyExponent(form.currency) !== null;
  const amountMinor = form.amount.trim() === "" || !currencyValid ? null : majorInputToMinor(form.amount, form.currency);
  const amountInvalid = form.amount.trim() !== "" && currencyValid && amountMinor === null;
  const lateDays = filing.dueDate ? daysBetween(filing.dueDate, form.filedOn) : null;
  const late = lateDays !== null && lateDays > 0;
  const lateInvalid = late && form.lateFilingReason.trim().length < LATE_REASON_MIN;
  const futureFiled = form.filedOn > today;
  const dateValid = isIsoDate(form.filedOn) && !futureFiled;
  const valid = dateValid && !amountInvalid && !lateInvalid && currencyValid;
  const formName = filing.formCode ?? t(`${NS}.not_recorded`, "Not recorded");
  const close = () => { if (!pending) onClose(); };

  const record = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (pending) return;
    if (!valid) {
      document.getElementById(!dateValid ? "outcome-filed-on" : !currencyValid ? "outcome-currency" : amountInvalid ? "outcome-amount" : "outcome-late")?.focus();
      return;
    }
    setProblem(null);
    const body: Record<string, unknown> = { filingId: filing.id, filedOn: form.filedOn, currency: form.currency };
    if (form.acknowledgementNumber.trim()) body.acknowledgementNumber = form.acknowledgementNumber.trim();
    if (amountMinor !== null) body.amountRemittedMinor = amountMinor;
    if (form.challanReference.trim()) body.challanReference = form.challanReference.trim();
    if (form.authority.trim()) body.authority = form.authority.trim();
    if (form.lateFilingReason.trim()) body.lateFilingReason = form.lateFilingReason.trim();
    const result = await submit("/api/v1/statutory-register", body, t(`${NS}.outcome_failed`, "The filing outcome could not be recorded."));
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    onDone(t(`${NS}.outcome_done`, "Filing outcome recorded for {form} {period}.", { form: formName, period: filing.period ?? "" }));
  };

  const optional = <OptionalMark>{t(`${NS}.optional`, "(optional)")}</OptionalMark>;
  const checks: CheckItem[] = [
    dateValid ? { id: "date", severity: "ok", text: t(`${NS}.outcome_check_date`, "The filing date is not in the future.") } : { id: "date", severity: "block", text: t(`${NS}.err_future`, "The date cannot be in the future.") },
    ...(lateDays === null ? [{ id: "timing", severity: "info" as const, text: t(`${NS}.outcome_check_no_due`, "This filing has no due date, so lateness is not assessed.") }]
      : late ? [{ id: "timing", severity: (lateInvalid ? "block" : "warn") as "block" | "warn", text: t(`${NS}.outcome_check_late`, "{days, plural, one {Filed # day after the due date: a reason of at least {min} characters is required.} other {Filed # days after the due date: a reason of at least {min} characters is required.}}", { days: lateDays, min: LATE_REASON_MIN }) }]
        : [{ id: "timing", severity: "ok" as const, text: t(`${NS}.outcome_check_on_time`, "Filed on or before the due date.") }]),
    ...(currencyValid ? [] : [{ id: "currency", severity: "block" as const, text: t(`${NS}.err_currency`, "Enter a three-letter ISO currency code.") }]),
    ...(amountInvalid ? [{ id: "amount", severity: "block" as const, text: t(`${NS}.err_amount`, "Enter a non-negative amount.") }] : []),
  ];
  const status: FootStatusValue = problem ? { tone: "failed", text: problem.message }
    : !valid ? { tone: "block", text: t(`${NS}.outcome_foot_block`, "Resolve the checks in the summary to record the outcome.") }
      : { tone: "ready", text: t(`${NS}.outcome_foot_ready`, "Recording files {form} {period} as filed on the date entered; the receipt can then be printed.", { form: formName, period: filing.period ?? "" }) };
  const amountText = amountMinor !== null ? formatMoney(amountMinor, form.currency, locale) : null;

  return (
    <KitDialog archetype="form" open onClose={close} labelledBy="filing-receipt-title" busy={pending}>
      <DialogFrame titleId="filing-receipt-title" icon={FileCheck2} tone="info" onSubmit={(event) => void record(event)} onClose={close} closeDisabled={pending}
        title={t(`${NS}.outcome_title`, "Record filing outcome")}
        subtitle={t(`${NS}.outcome_intro`, "No outcome is recorded for this filing yet. Record what was filed with the authority.")}
        headerExtra={<Pill tone={bandTone(filing.band)}>{t(`${NS}.receipt_sub`, "{form} · {period}", { form: formName, period: filing.period ?? "" })} · {filingStatusLabel(t, filing.status)}</Pill>}
        closeLabel={t(`${NS}.close`, "Close")} status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={pending}>{t(`${NS}.cancel`, "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={Send} busy={pending}>{pending ? t(`${NS}.saving`, "Saving…") : t(`${NS}.outcome_submit`, "Record outcome")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t(`${NS}.outcome_summary`, "Outcome summary")} aside={(
          <>
            <SummaryHeadline eyebrow={t(`${NS}.outcome_amount`, "Amount remitted")} value={amountText ?? t(`${NS}.not_recorded`, "Not recorded")}
              caption={t(`${NS}.outcome_amount_caption`, "Leave the amount blank for a return that carries no payment.")} />
            <CheckList items={checks} label={t(`${NS}.acc_checks`, "Checks")} />
            <Callout tone="info">{disclaimer}</Callout>
          </>
        )}>
          <DialogSection id="outcome-facts-head" icon={FileText} tone="info" title={t(`${NS}.filing_facts`, "Filing")}>
            <FactList items={filingFacts(t, filing, locale)} label={t(`${NS}.filing_facts`, "Filing")} />
          </DialogSection>
          <DialogSection id="outcome-filed-head" step={1} done={dateValid} title={t(`${NS}.outcome_step_filed`, "Filed with the authority")}>
            <DialogGrid columns={3}>
              <FilledField id="outcome-filed-on" type="date" required label={t(`${NS}.outcome_filed_on`, "Filed on")} value={form.filedOn} max={today} onChange={set("filedOn")}
                error={futureFiled || errors.filedOn ? (errors.filedOn ?? t(`${NS}.err_future`, "The date cannot be in the future.")) : undefined} />
              <FilledField id="outcome-ack" label={<>{t(`${NS}.outcome_ack`, "Acknowledgement / TRRN")} {optional}</>} maxLength={REF_MAX} value={form.acknowledgementNumber} onChange={set("acknowledgementNumber")} error={errors.acknowledgementNumber} />
              <FilledField id="outcome-authority" label={<>{t(`${NS}.outcome_authority`, "Authority")} {optional}</>} maxLength={AUTHORITY_MAX} value={form.authority} onChange={set("authority")} error={errors.authority} />
            </DialogGrid>
          </DialogSection>
          <DialogSection id="outcome-money-head" step={2} done={currencyValid && !amountInvalid} title={t(`${NS}.outcome_step_money`, "Remittance")}>
            <DialogGrid columns={3}>
              <FilledField id="outcome-amount" inputMode="decimal" label={<>{t(`${NS}.outcome_amount`, "Amount remitted")} {optional}</>} value={form.amount} onChange={set("amount")}
                hint={amountText ?? undefined}
                error={amountInvalid || errors.amountRemittedMinor ? (errors.amountRemittedMinor ?? t(`${NS}.err_amount`, "Enter a non-negative amount.")) : undefined} />
              <FilledField id="outcome-currency" required label={t(`${NS}.outcome_currency`, "Currency")} maxLength={3} value={form.currency}
                onChange={(e) => { setForm((f) => ({ ...f, currency: e.target.value.toUpperCase() })); setProblem(null); }}
                error={form.currency && !currencyValid ? t(`${NS}.err_currency`, "Enter a three-letter ISO currency code.") : errors.currency} />
              <FilledField id="outcome-challan" label={<>{t(`${NS}.outcome_challan`, "Challan / bank reference")} {optional}</>} maxLength={REF_MAX} value={form.challanReference} onChange={set("challanReference")} error={errors.challanReference} />
            </DialogGrid>
          </DialogSection>
          {late && (
            <DialogSection id="outcome-late-head" step={3} done={!lateInvalid} grow title={t(`${NS}.outcome_late_reason`, "Late filing reason")}>
              <FilledField as="textarea" id="outcome-late" className={local.growField} required label={t(`${NS}.outcome_late_reason`, "Late filing reason")} rows={3} maxLength={NOTE_MAX}
                value={form.lateFilingReason} onChange={set("lateFilingReason")}
                hint={t(`${NS}.text_count`, "{count}/{max}", { count: form.lateFilingReason.length, max: NOTE_MAX })}
                error={(lateInvalid && form.lateFilingReason.length > 0) || errors.lateFilingReason ? (errors.lateFilingReason ?? t(`${NS}.err_late_reason`, "Filed after the due date: explain the delay in at least {min} characters.", { min: LATE_REASON_MIN })) : undefined} />
            </DialogSection>
          )}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
