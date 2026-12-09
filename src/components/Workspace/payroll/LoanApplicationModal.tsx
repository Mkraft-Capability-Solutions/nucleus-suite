"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { Landmark, ShieldAlert } from "lucide-react";
import { DialogBody, DialogButton, DialogFrame, DialogGrid, DialogSection, Hint, InlineError, KitDialog, PersonChip, type FootStatusValue } from "@/components/ui/dialog-kit";
import { INTEREST_METHODS, LOAN_PURPOSES } from "@/lib/loan-constants";
import { formatMoney, sendJson, toMinorUnits, useResource, useSubmitKey } from "./payroll-client";
import { NS, usePayrollT } from "./PayrollParts";
import { LoanSummary } from "./LoanSummary";
import { departmentLabel, interestMethodLabel, loanPurposeLabel } from "./payroll-labels";
import type { GuarantorLock, LoanEligibility, PersonOption } from "./payroll-types";
import styles from "../PayrollView.module.css";
import { FilledField } from "@/components/Common/FilledField";

/**
 * Company loan application (FRM-CMB-01) posted to POST /api/v1/loans.
 * Client rules mirror `applyLoanSchema`: principal > 0, tenure 1–84 months, annual
 * rate 0–36 %, a configured purpose, 2–3 distinct guarantors other than the
 * borrower. Eligibility and the ceiling come from GET /api/v1/loans/eligibility;
 * the POST re-checks everything, and its message is shown when it refuses.
 */

type Field = "employeeId" | "principal" | "tenure" | "rate" | "purpose" | "guarantors";
type Errors = Partial<Record<Field, string>>;

function personLabel(person: PersonOption): string {
  return `${person.firstName} ${person.lastName} (${person.employeeCode})`.trim();
}

export default function LoanApplicationModal({ locks, onClose, onSaved, notify }: {
  locks: GuarantorLock[];
  onClose: () => void;
  onSaved: () => void;
  notify: (title: string, message: string, tone: "success" | "error" | "info") => void;
}) {
  const { t, locale } = usePayrollT();
  const people = useResource<PersonOption[]>("/api/v1/people?pageSize=100");
  const [employeeId, setEmployeeId] = useState("");
  const [principal, setPrincipal] = useState("");
  const [tenure, setTenure] = useState("12");
  const [rate, setRate] = useState("");
  const [purpose, setPurpose] = useState("");
  const [interestMethod, setInterestMethod] = useState("");
  const [guarantors, setGuarantors] = useState<[string, string, string]>(["", "", ""]);
  const [errors, setErrors] = useState<Errors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const submitKey = useSubmitKey();
  const firstFieldRef = useRef<HTMLSelectElement>(null);
  const eligibility = useResource<LoanEligibility>(employeeId ? `/api/v1/loans/eligibility?employeeId=${encodeURIComponent(employeeId)}` : null);
  const lockedIds = new Set(locks.map((lock) => lock.guarantorEmployeeId));
  const title = t(`${NS}.text_loan_modal_title`, "Apply for company welfare loan");

  useEffect(() => {
    firstFieldRef.current?.focus();
  }, []);

  const ready = eligibility.state.status === "ready" && employeeId ? eligibility.state.data : null;
  const currency = ready?.currency ?? "";
  const principalMinor = toMinorUnits(principal, currency);

  const validate = (): Errors => {
    const next: Errors = {};
    if (!employeeId) next.employeeId = t(`${NS}.text_err_applicant`, "Choose the applicant.");
    if (principalMinor === null || principalMinor <= 0) next.principal = t(`${NS}.text_err_principal`, "Enter a positive principal.");
    else if (ready?.ceilingMinor !== null && ready?.ceilingMinor !== undefined && principalMinor > ready.ceilingMinor) {
      next.principal = t(`${NS}.text_err_ceiling`, "The principal exceeds the eligible ceiling of {ceiling}.", { ceiling: formatMoney(ready.ceilingMinor, currency, locale) });
    }
    const months = Number(tenure);
    if (!Number.isInteger(months) || months < 1 || months > 84) next.tenure = t(`${NS}.text_err_tenure`, "Tenure must be 1 to 84 months.");
    const pct = Number(rate);
    if (rate.trim() === "" || !Number.isFinite(pct) || pct < 0 || pct > 36) next.rate = t(`${NS}.text_err_rate`, "The annual rate must be between 0 and 36 %.");
    if (!purpose) next.purpose = t(`${NS}.text_err_purpose`, "Choose a purpose.");
    const chosen = guarantors.filter(Boolean);
    if (chosen.length < 2) next.guarantors = t(`${NS}.text_err_two_guarantors`, "Two guarantors are mandatory.");
    else if (new Set(chosen).size !== chosen.length) next.guarantors = t(`${NS}.text_err_distinct`, "Guarantors must be different employees.");
    else if (chosen.includes(employeeId)) next.guarantors = t(`${NS}.text_err_self_guarantee`, "The borrower cannot guarantee their own loan.");
    else if (chosen.some((id) => lockedIds.has(id))) next.guarantors = t(`${NS}.text_err_locked`, "A locked guarantor cannot guarantee another loan.");
    return next;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    const found = validate();
    setErrors(found);
    setServerError(null);
    const first = Object.keys(found)[0];
    if (first) {
      document.getElementById(`loan-${first}`)?.focus();
      return;
    }
    const body = {
      employeeId,
      principalMinor,
      tenureMonths: Number(tenure),
      annualRatePct: Number(rate),
      purpose,
      guarantorEmployeeIds: guarantors.filter(Boolean),
      ...(interestMethod ? { interestMethod } : {}),
    };
    setPending(true);
    const result = await sendJson<{ id: string; indicativeInstalmentMinor: number | null }>("/api/v1/loans", body, { key: submitKey.key(JSON.stringify(body)), fallbackError: t(`${NS}.text_save_failed`, "This could not be saved. Check the details and try again.") });
    setPending(false);
    if (!result.ok) {
      setServerError(result.message);
      const mapped: Errors = {};
      for (const detail of result.details) {
        const key = detail.field.split(".")[0];
        if (key === "principalMinor") mapped.principal = detail.issue;
        else if (key === "tenureMonths") mapped.tenure = detail.issue;
        else if (key === "annualRatePct") mapped.rate = detail.issue;
        else if (key === "purpose") mapped.purpose = detail.issue;
        else if (key === "guarantorEmployeeIds") mapped.guarantors = detail.issue;
        else if (key === "employeeId") mapped.employeeId = detail.issue;
      }
      setErrors(mapped);
      notify(title, result.message, "error");
      return;
    }
    submitKey.reset();
    const emi = result.data?.indicativeInstalmentMinor ?? null;
    notify(title, emi !== null ? t(`${NS}.text_loan_submitted_emi`, "Application submitted. Indicative instalment: {emi}.", { emi: formatMoney(emi, currency, locale) }) : t(`${NS}.text_loan_submitted`, "Application submitted for guarantor consent and approval."), "success");
    onSaved();
    onClose();
  };

  const personList = people.state.status === "ready" ? people.state.data.filter((person) => person.status !== "separated") : [];

  const applicant = personList.find((person) => person.id === employeeId) ?? null;
  const chosenGuarantors = guarantors.filter(Boolean);
  const status: FootStatusValue = serverError ? { tone: "failed", text: serverError }
    : !employeeId ? { tone: "idle", text: t(`${NS}.text_loan_foot_applicant`, "Choose the applicant to check eligibility and the ceiling.") }
      : eligibility.state.status === "loading" ? { tone: "loading", text: t(`${NS}.text_checking_eligibility`, "Checking eligibility…") }
        : ready && !ready.eligible ? { tone: "warn", text: t(`${NS}.text_loan_foot_ineligible`, "The applicant is not eligible as things stand; the server will refuse unless the rules are met.") }
          : principalMinor === null || principalMinor <= 0 ? { tone: "idle", text: t(`${NS}.text_loan_foot_principal`, "Enter the principal, tenure and rate.") }
            : { tone: "ready", text: t(`${NS}.text_loan_foot_ready`, "Submitting requests {amount} over {months, plural, one {# month} other {# months}} and asks {count, plural, one {# guarantor} other {# guarantors}} for consent.", { amount: formatMoney(principalMinor, currency, locale), months: Number(tenure) || 0, count: chosenGuarantors.length }) };

  return (
    <KitDialog archetype="form" open onClose={() => { if (!pending) onClose(); }} labelledBy="loan-modal-title" busy={pending}>
      <DialogFrame titleId="loan-modal-title" icon={Landmark} hue={2} title={title} onSubmit={(event) => void submit(event)} onClose={onClose} closeDisabled={pending} closeLabel={t(`${NS}.text_close`, "Close")} status={status}
        subtitle={t(`${NS}.text_loan_modal_sub`, "Ceiling, guarantor lock and one-active-loan rules are enforced by the server.")}
        headerExtra={applicant ? <PersonChip label={t(`${NS}.text_applicant`, "Applicant employee")} name={`${applicant.firstName} ${applicant.lastName}`} meta={[applicant.employeeCode, applicant.department ? departmentLabel(t, applicant.department) : null]} locale={locale} hue={2} /> : undefined}
        actions={<>
          <DialogButton onClick={onClose} disabled={pending}>{t(`${NS}.text_cancel`, "Cancel")}</DialogButton>
          <DialogButton type="submit" variant="primary" intent="success" busy={pending}>{pending ? t(`${NS}.text_submitting`, "Submitting…") : t(`${NS}.text_submit_application`, "Submit application")}</DialogButton>
        </>}>
        <DialogBody asideLabel={t(`${NS}.text_loan_summary`, "Loan summary")} aside={<LoanSummary eligibility={eligibility.state} hasApplicant={Boolean(employeeId)} currency={currency} principalMinor={principalMinor} tenure={tenure} rate={rate} guarantorCount={chosenGuarantors.length} />}>
          {people.state.status === "error" && <InlineError message={people.state.message} />}
          {serverError && <InlineError message={serverError} />}
          <DialogSection id="loan-s1" step={1} done={Boolean(employeeId && purpose)} title={t(`${NS}.text_loan_section_who`, "Applicant and purpose")}>
            <DialogGrid columns={2}>
              <FilledField as="select" ref={firstFieldRef} id="loan-employeeId" required label={t(`${NS}.text_applicant`, "Applicant employee")} value={employeeId} error={errors.employeeId}
                onChange={(event) => setEmployeeId(event.target.value)} disabled={pending || people.state.status !== "ready"}>
                <option value="">{people.state.status === "loading" ? t(`${NS}.text_loading`, "Loading…") : t(`${NS}.text_choose`, "Choose…")}</option>
                {personList.map((person) => <option key={person.id} value={person.id}>{personLabel(person)}</option>)}
              </FilledField>
              <FilledField as="select" id="loan-purpose" required label={t(`${NS}.text_loan_purpose`, "Loan purpose")} value={purpose} onChange={(event) => setPurpose(event.target.value)} error={errors.purpose} disabled={pending}>
                <option value="">{t(`${NS}.text_choose`, "Choose…")}</option>
                {LOAN_PURPOSES.map((value) => <option key={value} value={value}>{loanPurposeLabel(t, value)}</option>)}
              </FilledField>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="loan-s2" step={2} done={principalMinor !== null && principalMinor > 0 && !errors.principal && !errors.tenure && !errors.rate && rate.trim() !== ""} title={t(`${NS}.text_loan_section_terms`, "Amount and terms")}>
            <DialogGrid columns={2}>
              <FilledField id="loan-principal" type="number" inputMode="decimal" min="0" step="0.01" required label={currency ? t(`${NS}.text_principal_in`, "Requested principal ({currency})", { currency }) : t(`${NS}.text_principal`, "Requested principal")} value={principal} onChange={(event) => setPrincipal(event.target.value)} error={errors.principal} disabled={pending} />
              <FilledField id="loan-tenure" type="number" min="1" max="84" step="1" required label={t(`${NS}.text_tenure_months`, "Tenure (months)")} value={tenure} onChange={(event) => setTenure(event.target.value)} error={errors.tenure} disabled={pending} />
              <FilledField id="loan-rate" type="number" min="0" max="36" step="0.01" required label={t(`${NS}.text_annual_rate`, "Annual interest rate (%)")} value={rate} onChange={(event) => setRate(event.target.value)} error={errors.rate} disabled={pending} />
              <FilledField as="select" id="loan-method" label={t(`${NS}.text_interest_method`, "Interest method (optional)")} value={interestMethod} onChange={(event) => setInterestMethod(event.target.value)} disabled={pending}
                hint={t(`${NS}.text_emi_server`, "The monthly instalment is calculated by the server once the method is recorded.")}>
                <option value="">{t(`${NS}.text_decide_at_approval`, "Decide at approval")}</option>
                {INTEREST_METHODS.map((method) => <option key={method} value={method}>{interestMethodLabel(t, method)}</option>)}
              </FilledField>
            </DialogGrid>
          </DialogSection>
          <DialogSection id="loan-s3" step={3} done={chosenGuarantors.length >= 2 && !errors.guarantors} title={t(`${NS}.text_guarantors_legend`, "Two active employee guarantors (third optional)")}
            description={t(`${NS}.text_guarantor_note`, "Each guarantor is asked for consent. Once they consent they are locked from borrowing or guaranteeing until this loan is repaid.")}>
            <DialogGrid columns={3}>
              {([0, 1, 2] as const).map((index) => (
                <FilledField as="select" key={index} id={index === 0 ? "loan-guarantors" : `loan-guarantor-${index}`} required={index < 2}
                  label={index === 2 ? t(`${NS}.text_guarantor_optional`, "Guarantor 3 (optional)") : t(`${NS}.text_guarantor_n`, "Guarantor {n}", { n: index + 1 })}
                  value={guarantors[index]} disabled={pending || people.state.status !== "ready"} error={index === 0 ? errors.guarantors : undefined}
                  onChange={(event) => setGuarantors((current) => { const next = [...current] as [string, string, string]; next[index] = event.target.value; return next; })}>
                  <option value="">{t(`${NS}.text_choose`, "Choose…")}</option>
                  {personList.filter((person) => person.id !== employeeId).map((person) => (
                    <option key={person.id} value={person.id} disabled={lockedIds.has(person.id)}>
                      {lockedIds.has(person.id) ? t(`${NS}.text_locked_option`, "{name} — locked", { name: personLabel(person) }) : personLabel(person)}
                    </option>
                  ))}
                </FilledField>
              ))}
            </DialogGrid>
          </DialogSection>
          <DialogSection id="loan-s4" icon={ShieldAlert} tone="neutral" title={t(`${NS}.text_override_label`, "Management exception override")}>
            <label className={styles.checkLabel}>
              <input type="checkbox" disabled checked={false} readOnly />
              {t(`${NS}.text_override_label`, "Management exception override")}
            </label>
            <Hint>{t(`${NS}.text_override_note`, "Exceptions to the ceiling or guarantor rules are granted at sanction, with a recorded waiver reason, by the approver — not on the application.")}</Hint>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
