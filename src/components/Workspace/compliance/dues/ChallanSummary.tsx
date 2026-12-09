"use client";

import { Callout, CheckList, FactList, Pill, SummaryHeadline, type CheckItem, type Fact } from "@/components/ui/dialog-kit";
import type { Translate } from "../api";
import { absMinorString, daysBetween, subtractMinorStrings } from "../dialog-math";
import { money, statusLabel } from "./format";
import { CHALLAN_LIMITS, SD_NS, type DueRow } from "./types";

export type ChallanDraft = { challanReference: string; paidOn: string; amount: string; bankReference: string; lateReason: string };

/** Live summary beside the challan form: what is paid against the liability, timing against the due date, and checks. */
export function ChallanSummary({ due, draft, amountMinor, errors, minorUnits, t, locale }: {
  due: DueRow;
  draft: ChallanDraft;
  amountMinor: string | null;
  errors: Record<string, string>;
  minorUnits: Record<string, number>;
  t: Translate;
  locale: string;
}) {
  const fmt = (minor: string | null) => money(minor, due.currency, minorUnits, locale, t);
  const diff = amountMinor === null ? null : subtractMinorStrings(amountMinor, due.totalMinor);
  const lateDays = due.dueDate && draft.paidOn ? daysBetween(due.dueDate, draft.paidOn) : null;
  const notEntered = t(`${SD_NS}.not_entered`, "Not entered yet");

  const diffFact: Fact = diff === null
    ? { id: "diff", label: t(`${SD_NS}.challan_difference`, "Difference"), value: notEntered, tone: "muted" }
    : diff === "0"
      ? { id: "diff", label: t(`${SD_NS}.challan_difference`, "Difference"), value: t(`${SD_NS}.challan_diff_none`, "Matches the liability"), tone: "ok" }
      : {
        id: "diff", label: t(`${SD_NS}.challan_difference`, "Difference"), tone: "warn",
        value: diff.startsWith("-")
          ? t(`${SD_NS}.challan_diff_short`, "{amount} less than the liability", { amount: fmt(absMinorString(diff)) })
          : t(`${SD_NS}.challan_diff_over`, "{amount} more than the liability", { amount: fmt(diff) }),
      };
  const facts: Fact[] = [
    { id: "liability", label: t(`${SD_NS}.col_total`, "Total due"), value: fmt(due.totalMinor) },
    { id: "paid", label: t(`${SD_NS}.amount_paid_plain`, "Amount paid"), value: amountMinor === null ? notEntered : fmt(amountMinor), tone: amountMinor === null ? "muted" : undefined },
    diffFact,
  ];

  const checks: CheckItem[] = [
    errors.challanReference ? { id: "ref", severity: "block", text: errors.challanReference } : { id: "ref", severity: "ok", text: t(`${SD_NS}.check_reference`, "Challan reference entered.") },
    errors.paidOn ? { id: "date", severity: "block", text: errors.paidOn } : { id: "date", severity: "ok", text: t(`${SD_NS}.check_date`, "Payment date entered.") },
    errors.amount ? { id: "amount", severity: "block", text: errors.amount } : { id: "amount", severity: "ok", text: t(`${SD_NS}.check_amount`, "Amount paid entered.") },
    ...(lateDays !== null && lateDays > 0
      ? [{ id: "late", severity: (draft.lateReason.trim().length < CHALLAN_LIMITS.lateReasonMin ? "block" : "warn") as "block" | "warn", text: t(`${SD_NS}.paid_late`, "{days, plural, one {Paid # day late} other {Paid # days late}}", { days: lateDays }) }]
      : lateDays !== null ? [{ id: "late", severity: "ok" as const, text: t(`${SD_NS}.check_on_time`, "Paid on or before the due date.") }]
        : !due.dueDate ? [{ id: "late", severity: "info" as const, text: t(`${SD_NS}.unscheduled`, "Not in the obligation calendar") }] : []),
    ...(due.provisional ? [{ id: "provisional", severity: "warn" as const, text: t(`${SD_NS}.provisional`, "Provisional: the payroll run is not finalized") }] : []),
  ];

  return (
    <>
      <SummaryHeadline eyebrow={t(`${SD_NS}.amount_paid_plain`, "Amount paid")} value={amountMinor === null ? notEntered : fmt(amountMinor)}
        pill={<Pill tone={due.status === "filed" ? "ok" : due.status === "late" ? "danger" : "warn"}>{statusLabel(t, due.status)}</Pill>}
        caption={t(`${SD_NS}.liability`, "Liability {amount}", { amount: fmt(due.totalMinor) })} />
      <FactList items={facts} label={t(`${SD_NS}.challan_summary`, "Challan summary")} />
      <CheckList items={checks} label={t(`${SD_NS}.challan_checks`, "Checks")} />
      <Callout tone="info">{t(`${SD_NS}.disclaimer`, "A challan records a payment already made at the bank or on the authority's portal. Nothing is transmitted from here.")}</Callout>
    </>
  );
}
