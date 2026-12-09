"use client";

import { useState, type FormEvent } from "react";
import { Landmark, ReceiptText, Save } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, FactList, GridFull, Hint, KitDialog, OptionalMark, Pill, StatTiles, type FootStatusValue } from "@/components/ui/dialog-kit";
import { decimalToMinor, minorToDecimalString } from "@/lib/money/minor-string";
import { fieldErrors, formatNumber, useSubmit, useT } from "../api";
import local from "../ComplianceDialogs.module.css";
import { ChallanSummary, type ChallanDraft } from "./ChallanSummary";
import { dateLabel, exponentFor, headLabel, money, periodLabel, statusLabel } from "./format";
import { CHALLAN_LIMITS, SD_NS, type DueRow, type DueStatus } from "./types";

type Props = {
  due: DueRow;
  period: string;
  today: string;
  minorUnits: Record<string, number>;
  onClose: () => void;
  onSaved: (message: string) => void;
};

const FIELD_ORDER: Array<[keyof ChallanDraft, string]> = [["challanReference", "challan-ref"], ["paidOn", "challan-paid-on"], ["amount", "challan-amount"], ["lateReason", "challan-late"]];

/**
 * Records (or corrects) the challan for one due: POST /api/v1/statutory-dues with one Idempotency-Key per payload. The
 * amount is typed in major units and converted to minor units exactly (no floating point) with the currency exponent.
 */
export default function ChallanDialog({ due, period, today, minorUnits, onClose, onSaved }: Props) {
  const { t, locale } = useT();
  const exponent = exponentFor(due.currency, minorUnits);
  const existing = due.challan;
  const [form, setForm] = useState<ChallanDraft>({
    challanReference: existing?.challanReference ?? "",
    paidOn: existing?.paidOn ?? "",
    amount: existing ? minorToDecimalString(existing.amountPaidMinor, exponent) ?? "" : minorToDecimalString(due.totalMinor, exponent) ?? "",
    bankReference: existing?.bankReference ?? "",
    lateReason: existing?.lateReason ?? "",
  });
  const [touched, setTouched] = useState(false);
  const { submit, pending } = useSubmit();
  const [problem, setProblem] = useState<{ message: string; fields: Record<string, string> } | null>(null);
  const fmt = (minor: string | null) => money(minor, due.currency, minorUnits, locale, t);

  const amountMinor = decimalToMinor(form.amount, exponent);
  const late = Boolean(due.dueDate && form.paidOn && form.paidOn > due.dueDate);
  const errors: Record<string, string> = {};
  if (form.challanReference.trim().length < CHALLAN_LIMITS.referenceMin) errors.challanReference = t(`${SD_NS}.reference_error`, "Enter the challan reference.");
  if (!form.paidOn) errors.paidOn = t(`${SD_NS}.date_error`, "Enter the payment date.");
  else if (form.paidOn > today) errors.paidOn = t(`${SD_NS}.future_error`, "The payment date cannot be in the future.");
  if (amountMinor === null) errors.amount = t(`${SD_NS}.amount_error`, "Enter the amount paid, with at most {digits, plural, =0 {no decimals} one {# decimal} other {# decimals}}.", { digits: exponent });
  if (late && form.lateReason.trim().length < CHALLAN_LIMITS.lateReasonMin) errors.lateReason = t(`${SD_NS}.late_reason_error`, "A payment after the due date needs a reason of at least {min} characters.", { min: CHALLAN_LIMITS.lateReasonMin });
  const server = problem?.fields ?? {};
  const shown = touched ? { ...errors, ...server } : server;
  const set = (field: keyof ChallanDraft) => (event: { target: { value: string } }) => {
    setForm((current) => ({ ...current, [field]: event.target.value }));
    setProblem(null);
  };
  const close = () => { if (!pending) onClose(); };
  const headName = headLabel(t, due.head);
  const entity = due.legalEntityName ?? t("common.not_available", "Not available");

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setTouched(true);
    if (pending) return;
    const first = FIELD_ORDER.find(([field]) => errors[field]);
    if (first || amountMinor === null) {
      document.getElementById(first?.[1] ?? "challan-amount")?.focus();
      return;
    }
    const result = await submit<{ id: string; status: DueStatus }>("/api/v1/statutory-dues", {
      period,
      head: due.head,
      legalEntityId: due.legalEntityId,
      stateCode: due.stateCode,
      challanReference: form.challanReference.trim(),
      paidOn: form.paidOn,
      amountPaidMinor: amountMinor,
      currency: due.currency,
      bankReference: form.bankReference.trim() || undefined,
      lateReason: form.lateReason.trim() || undefined,
    }, t(`${SD_NS}.save_failed`, "The challan could not be saved."));
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setProblem({ message: result.problem?.message ?? t(`${SD_NS}.save_failed`, "The challan could not be saved."), fields: fields.amountPaidMinor ? { ...fields, amount: fields.amountPaidMinor } : fields });
      return;
    }
    onSaved(t(`${SD_NS}.saved_body`, "{head} · {entity}: {status}.", { head: headName, entity: due.legalEntityName ?? "", status: statusLabel(t, result.data?.status ?? "filed") }));
  };

  const blocking = Object.keys(errors).length;
  const status: FootStatusValue = problem ? { tone: "failed", text: problem.message }
    : blocking > 0 ? { tone: touched ? "block" : "idle", text: t(`${SD_NS}.foot_block`, "{count, plural, one {# detail needs attention before the challan can be saved.} other {# details need attention before the challan can be saved.}}", { count: blocking }) }
      : { tone: "ready", text: t(`${SD_NS}.foot_ready`, "Saving records {amount} paid on {date} against {head} for {entity}.", { amount: fmt(amountMinor), date: dateLabel(form.paidOn, locale) ?? form.paidOn, head: headName, entity }) };
  const optional = <OptionalMark>{t(`${SD_NS}.optional`, "(optional)")}</OptionalMark>;

  return (
    <KitDialog archetype="form" open onClose={close} labelledBy="challan-title" busy={pending}>
      <DialogFrame titleId="challan-title" icon={ReceiptText} hue={4} onSubmit={(event) => void save(event)} onClose={close} closeDisabled={pending}
        title={t(`${SD_NS}.challan_title`, "Challan for {head}", { head: headName })}
        subtitle={t(`${SD_NS}.challan_sub`, "{entity} · {period}", { entity, period: periodLabel(period, locale) })}
        headerExtra={existing ? <Pill tone="info">{t(`${SD_NS}.edit_challan`, "Correct challan")}</Pill> : null}
        closeLabel={t(`${SD_NS}.close`, "Close")} status={status}
        actions={(
          <>
            <DialogButton onClick={close} disabled={pending}>{t("common.cancel", "Cancel")}</DialogButton>
            <DialogButton type="submit" variant="primary" intent="success" icon={Save} busy={pending}>{pending ? t(`${SD_NS}.saving`, "Saving…") : t(`${SD_NS}.save_challan`, "Save challan")}</DialogButton>
          </>
        )}>
        <DialogBody asideLabel={t(`${SD_NS}.challan_summary`, "Challan summary")}
          aside={<ChallanSummary due={due} draft={form} amountMinor={amountMinor} errors={errors} minorUnits={minorUnits} t={t} locale={locale} />}>
          <DialogSection id="challan-due-head" icon={Landmark} hue={4} title={t(`${SD_NS}.challan_due_head`, "What is due")}>
            <StatTiles items={[
              { id: "employee", label: t(`${SD_NS}.col_employee_share`, "Employee share"), value: fmt(due.employeeMinor) },
              { id: "employer", label: t(`${SD_NS}.col_employer_share`, "Employer share"), value: due.employerMinor === null ? t(`${SD_NS}.employer_not_computed`, "Not computed") : fmt(due.employerMinor) },
              { id: "total", label: t(`${SD_NS}.col_total`, "Total due"), value: fmt(due.totalMinor), tone: "info" },
            ]} />
            {due.employerMinor === null ? <Hint>{t(`${SD_NS}.employer_note`, "The payroll runs carry no employer contribution lines, so the employer share is shown as not computed rather than as zero.")}</Hint> : null}
            <FactList label={t(`${SD_NS}.challan_due_head`, "What is due")} items={[
              { id: "state", label: t(`${SD_NS}.col_state`, "State"), value: due.stateCode ?? t(`${SD_NS}.central`, "Central") },
              { id: "employees", label: t(`${SD_NS}.col_employees`, "Employees"), value: t(`${SD_NS}.employees`, "{count, plural, one {# employee} other {# employees}}", { count: due.employees }) },
              {
                id: "due", label: t(`${SD_NS}.col_due`, "Due"),
                value: due.dueDate ? t(`${SD_NS}.due_on`, "Due {date}", { date: dateLabel(due.dueDate, locale) ?? "" }) : t(`${SD_NS}.unscheduled`, "Not in the obligation calendar"),
                tone: due.overdueDays ? "danger" : due.dueDate ? undefined : "muted",
              },
              ...(due.overdueDays ? [{ id: "overdue", label: t(`${SD_NS}.col_status`, "Status"), value: t(`${SD_NS}.overdue_days`, "{days, plural, one {# day overdue} other {# days overdue}}", { days: due.overdueDays }), tone: "danger" as const }] : []),
            ]} />
          </DialogSection>
          <DialogSection id="challan-pay-head" step={1} done={!errors.challanReference && !errors.paidOn && !errors.amount} title={t(`${SD_NS}.challan_payment_head`, "Payment made")}>
            <DialogGrid columns={3}>
              <GridFull>
                <FilledField id="challan-ref" required autoFocus label={t(`${SD_NS}.challan_reference`, "Challan reference (CIN, TRRN or BSR serial)")}
                  maxLength={CHALLAN_LIMITS.referenceMax} value={form.challanReference} onChange={set("challanReference")} error={shown.challanReference} />
              </GridFull>
              <FilledField id="challan-paid-on" type="date" required max={today} label={t(`${SD_NS}.paid_on`, "Paid on")} value={form.paidOn} onChange={set("paidOn")} error={shown.paidOn} />
              <FilledField id="challan-amount" inputMode="decimal" required label={t(`${SD_NS}.amount_paid`, "Amount paid ({currency})", { currency: due.currency })}
                value={form.amount} onChange={set("amount")} error={shown.amount} hint={amountMinor !== null ? fmt(amountMinor) : undefined} />
              <FilledField id="challan-bank" label={<>{t(`${SD_NS}.bank_reference`, "Bank reference")} {optional}</>} maxLength={CHALLAN_LIMITS.bankReferenceMax}
                value={form.bankReference} onChange={set("bankReference")} error={shown.bankReference} />
            </DialogGrid>
          </DialogSection>
          {late && (
            <DialogSection id="challan-late-head" step={2} done={!errors.lateReason} grow title={t(`${SD_NS}.late_reason`, "Reason for late payment")}>
              <FilledField as="textarea" id="challan-late" className={local.growField} required rows={3} label={t(`${SD_NS}.late_reason`, "Reason for late payment")}
                maxLength={CHALLAN_LIMITS.noteMax} value={form.lateReason} onChange={set("lateReason")} error={shown.lateReason}
                hint={t(`${SD_NS}.text_count`, "{count}/{max}", { count: formatNumber(form.lateReason.length, locale), max: formatNumber(CHALLAN_LIMITS.noteMax, locale) })} />
            </DialogSection>
          )}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
