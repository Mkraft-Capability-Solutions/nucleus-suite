"use client";

import { CheckList, EmptyState, FactList, InlineError, Meter, SkeletonStack, SummaryHeadline, type CheckItem } from "@/components/ui/dialog-kit";
import { HandCoins } from "lucide-react";
import { formatMoney, formatNumber, type Resource } from "./payroll-client";
import { NS, usePayrollT } from "./PayrollParts";
import { usedShare } from "./desk-summary";
import type { LoanEligibility } from "./payroll-types";

/** Live loan summary: eligibility and ceiling from GET /api/v1/loans/eligibility, and the terms as typed. The instalment is the server's. */
export function LoanSummary({ eligibility, hasApplicant, currency, principalMinor, tenure, rate, guarantorCount }: {
  eligibility: Resource<LoanEligibility>; hasApplicant: boolean; currency: string; principalMinor: number | null; tenure: string; rate: string; guarantorCount: number;
}) {
  const { t, locale } = usePayrollT();
  if (!hasApplicant) {
    return <EmptyState icon={HandCoins} hue={2} title={t(`${NS}.text_loan_empty_title`, "No applicant yet")} body={t(`${NS}.text_loan_empty_body`, "Choose the applicant to see eligibility, the ceiling and the checks.")} />;
  }
  if (eligibility.status === "loading") return <SkeletonStack shapes={["title", "line", "block", "line"]} label={t(`${NS}.text_checking_eligibility`, "Checking eligibility…")} />;
  if (eligibility.status === "error") return <InlineError message={eligibility.message} />;
  const data = eligibility.data;
  const na = t(`${NS}.text_not_available`, "Not available");
  const money = (minor: number | null) => (minor === null || !currency ? na : formatMoney(minor, currency, locale));
  const share = usedShare(principalMinor, data.ceilingMinor);
  const over = share !== null && share > 1;
  const checks: CheckItem[] = [
    data.eligible
      ? { id: "eligible", severity: "ok", text: t(`${NS}.text_loan_eligible`, "The applicant is eligible.") }
      : { id: "eligible", severity: "block", text: t(`${NS}.text_loan_not_eligible`, "The applicant is not eligible.") },
    ...data.reasons.map((reason, index) => ({ id: `reason-${index}`, severity: "warn" as const, text: reason })),
    ...(data.requiresDirectorOverride ? [{ id: "override", severity: "warn" as const, text: t(`${NS}.text_loan_director_override`, "This loan needs a director's override at sanction.") }] : []),
    ...(over ? [{ id: "ceiling", severity: "block" as const, text: t(`${NS}.text_err_ceiling`, "The principal exceeds the eligible ceiling of {ceiling}.", { ceiling: money(data.ceilingMinor) }) }] : []),
    guarantorCount >= 2
      ? { id: "guarantors", severity: "ok", text: t(`${NS}.text_loan_guarantors_ok`, "{count, plural, one {# guarantor} other {# guarantors}} chosen.", { count: guarantorCount }) }
      : { id: "guarantors", severity: "info", text: t(`${NS}.text_err_two_guarantors`, "Two guarantors are mandatory.") },
  ];
  return (
    <>
      <SummaryHeadline eyebrow={t(`${NS}.text_loan_requested`, "Requested principal")} value={money(principalMinor)}
        caption={t(`${NS}.text_ceiling`, "Eligible ceiling: {ceiling} ({years} years of service).", { ceiling: money(data.ceilingMinor), years: data.serviceYears })} />
      {share !== null && <Meter value={share} tone={over ? "danger" : "ok"} label={t(`${NS}.text_loan_ceiling_used`, "Principal against ceiling")} valueText={`${Math.round(share * 100)}%`} />}
      <FactList items={[
        { id: "tenure", label: t(`${NS}.text_tenure_months`, "Tenure (months)"), value: tenure.trim() ? formatNumber(Number(tenure), locale) : na },
        { id: "rate", label: t(`${NS}.text_annual_rate`, "Annual interest rate (%)"), value: rate.trim() ? formatNumber(Number(rate), locale, 2) : na },
        { id: "emi", label: t(`${NS}.text_loan_instalment`, "Monthly instalment"), value: t(`${NS}.text_loan_instalment_server`, "Calculated by the server"), tone: "muted" },
      ]} />
      <CheckList items={checks} label={t(`${NS}.text_loan_checks`, "Checks")} />
    </>
  );
}
