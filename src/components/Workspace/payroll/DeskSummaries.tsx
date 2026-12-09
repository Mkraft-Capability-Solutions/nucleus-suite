"use client";

import { CheckList, FactList, Meter, StatTiles, SummaryHeadline, type CheckItem } from "@/components/ui/dialog-kit";
import { formatDate, formatMoney } from "./payroll-client";
import { usePayrollT } from "./PayrollParts";
import { usedShare } from "./desk-summary";
import { TE } from "./travel-expense-labels";

/** Live summaries for the travel-request and expense-claim forms; figures are previews, the server decides. */

export function TravelSummary({ currency, days, estimateMinor, advanceMinor, ceiling, origin, destination, startDate, endDate, advancePercent }: {
  currency: string; days: number | null; estimateMinor: number | null; advanceMinor: number | null; ceiling: number | null;
  origin: string; destination: string; startDate: string; endDate: string; advancePercent: number | null;
}) {
  const { t, locale } = usePayrollT();
  const na = t(`${TE}.text_not_entered`, "Not entered yet");
  const money = (minor: number | null) => (minor === null || !currency ? na : formatMoney(minor, currency, locale));
  const share = usedShare(advanceMinor, ceiling);
  const over = share !== null && share > 1;
  const checks: CheckItem[] = [
    ...(currency ? [] : [{ id: "currency", severity: "block" as const, text: t(`${TE}.text_err_currency`, "Your legal entity has no currency configured, so amounts cannot be entered.") }]),
    ...(over ? [{ id: "advance", severity: "block" as const, text: t(`${TE}.text_err_advance_policy`, "The policy allows an advance of at most {amount}.", { amount: money(ceiling) }) }] : []),
    advancePercent === null
      ? { id: "policy", severity: "info" as const, text: t(`${TE}.text_advance_no_cap`, "No advance percentage cap is configured; the advance may not exceed the estimate.") }
      : { id: "policy", severity: over ? "warn" as const : "ok" as const, text: t(`${TE}.text_advance_cap`, "Advance capped at {pct}% of the estimate by the travel policy.", { pct: advancePercent }) },
  ];
  return (
    <>
      <SummaryHeadline eyebrow={t(`${TE}.text_estimated_cost_short`, "Estimated cost")} value={money(estimateMinor)}
        caption={days !== null ? t(`${TE}.text_trip_days`, "{days, plural, one {# day} other {# days}} on the road", { days }) : undefined} />
      <FactList items={[
        { id: "route", label: t(`${TE}.text_route`, "Route"), value: origin && destination ? t(`${TE}.text_route_value`, "{from} to {to}", { from: origin, to: destination }) : na, tone: origin && destination ? undefined : "muted" },
        { id: "dates", label: t(`${TE}.text_dates`, "Dates"), value: days !== null ? t(`${TE}.text_date_range`, "{start} – {end}", { start: formatDate(startDate, locale) ?? startDate, end: formatDate(endDate, locale) ?? endDate }) : na, tone: days !== null ? undefined : "muted" },
      ]} />
      <StatTiles items={[
        { id: "advance", label: t(`${TE}.text_advance_short`, "Advance"), value: money(advanceMinor), tone: over ? "danger" : undefined },
        { id: "ceiling", label: t(`${TE}.text_advance_ceiling`, "Advance ceiling"), value: money(ceiling) },
      ]} />
      {share !== null && <Meter value={share} tone={over ? "danger" : "ok"} label={t(`${TE}.text_advance_used`, "Advance against ceiling")} valueText={`${Math.round(share * 100)}%`} />}
      <CheckList items={checks} label={t(`${TE}.text_checks`, "Checks")} />
    </>
  );
}

export type ClaimLinePreview = { key: string; index: number; minor: number | null; overLimit: boolean; receiptMissing: boolean; uploading: boolean };

export function ClaimSummary({ currency, totalMinor, lines, maxLines, policyConfigured }: {
  currency: string; totalMinor: number; lines: readonly ClaimLinePreview[]; maxLines: number; policyConfigured: boolean;
}) {
  const { t, locale } = usePayrollT();
  const checks: CheckItem[] = [
    ...(currency ? [] : [{ id: "currency", severity: "block" as const, text: t(`${TE}.text_err_currency`, "Your legal entity has no currency configured, so amounts cannot be entered.") }]),
    ...lines.filter((line) => line.overLimit).map((line) => ({ id: `over-${line.key}`, severity: "warn" as const, text: t(`${TE}.text_line_over_limit`, "Line {n} is above the category limit and needs a justification.", { n: line.index + 1 }) })),
    ...lines.filter((line) => line.receiptMissing).map((line) => ({ id: `rcpt-${line.key}`, severity: "warn" as const, text: t(`${TE}.text_line_receipt_missing`, "Line {n} needs a receipt.", { n: line.index + 1 }) })),
    ...lines.filter((line) => line.uploading).map((line) => ({ id: `up-${line.key}`, severity: "info" as const, text: t(`${TE}.text_line_uploading`, "Line {n}: receipt uploading…", { n: line.index + 1 }) })),
    policyConfigured
      ? { id: "policy", severity: "ok" as const, text: t(`${TE}.text_policy_applied`, "Category limits and receipt rules from your expense policy are checked per line.") }
      : { id: "policy", severity: "info" as const, text: t(`${TE}.text_policy_unconfigured`, "No expense policy is configured for your organisation: no category limit applies and every line needs a receipt.") },
  ];
  const priced = lines.filter((line) => line.minor !== null).length;
  return (
    <>
      <SummaryHeadline eyebrow={t(`${TE}.text_claim_total_short`, "Claim total")} value={currency ? formatMoney(totalMinor, currency, locale) : t(`${TE}.text_currency_unknown`, "your entity currency")}
        caption={t(`${TE}.text_lines_priced`, "{priced} of {count, plural, one {# line} other {# lines}} priced", { priced, count: lines.length })} />
      <Meter value={lines.length / maxLines} label={t(`${TE}.text_lines_used`, "Lines used")} valueText={t(`${TE}.text_lines_of_max`, "{count} of {max}", { count: lines.length, max: maxLines })} />
      <CheckList items={checks} label={t(`${TE}.text_checks`, "Checks")} />
    </>
  );
}
