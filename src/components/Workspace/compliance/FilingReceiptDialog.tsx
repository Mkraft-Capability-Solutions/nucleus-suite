"use client";

import { Download, ShieldCheck } from "lucide-react";
import { Callout, DialogBody, DialogButton, DialogFrame, DialogSection, FactList, KitDialog, Pill, type Fact } from "@/components/ui/dialog-kit";
import { NS, formatDate, formatMoney, printRecord, useT } from "./api";
import { FilingOutcomeForm } from "./FilingOutcomeForm";
import type { FilingRow } from "./types";

/**
 * Statutory challan evidence for one filing. With an outcome on record it is a read-only receipt (printable from the
 * stored data); without one it opens the outcome form, which posts to POST /api/v1/statutory-register.
 */
export function FilingReceiptDialog({ filing, disclaimer, currency, onClose, onDone }: {
  filing: FilingRow;
  disclaimer: string;
  /** Currency the register reports for remittances (pre-fills the outcome form); the person can change it. */
  currency?: string | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  if (!filing.outcome) return <FilingOutcomeForm filing={filing} disclaimer={disclaimer} currency={currency ?? ""} onClose={onClose} onDone={onDone} />;
  return <FilingReceipt filing={filing} outcome={filing.outcome} disclaimer={disclaimer} onClose={onClose} />;
}

function FilingReceipt({ filing, outcome, disclaimer, onClose }: { filing: FilingRow; outcome: NonNullable<FilingRow["outcome"]>; disclaimer: string; onClose: () => void }) {
  const { t, locale } = useT();
  const notRecorded = t(`${NS}.not_recorded`, "Not recorded");
  const title = t(`${NS}.receipt_title`, "Statutory challan evidence");
  const lateText = outcome.late
    ? t(`${NS}.receipt_late_days`, "{days, plural, one {# day late} other {# days late}}: {reason}", { days: outcome.lateByDays ?? 0, reason: outcome.lateFilingReason ?? notRecorded })
    : t(`${NS}.receipt_on_time`, "On time");
  const rows: Array<[string, string, Fact["tone"]?]> = [
    [t(`${NS}.receipt_form`, "Form"), filing.formCode ?? notRecorded],
    [t(`${NS}.receipt_jurisdiction`, "Jurisdiction"), filing.stateCode ?? notRecorded],
    [t(`${NS}.receipt_period`, "Wage period"), filing.period ?? notRecorded],
    [t(`${NS}.receipt_filed_on`, "Filed on"), formatDate(outcome.filedOn, locale) ?? notRecorded],
    [t(`${NS}.receipt_ack`, "Acknowledgement / TRRN"), outcome.acknowledgementNumber ?? notRecorded, outcome.acknowledgementNumber ? undefined : "muted"],
    [t(`${NS}.receipt_challan`, "Challan / bank reference"), outcome.challanReference ?? notRecorded, outcome.challanReference ? undefined : "muted"],
    [t(`${NS}.receipt_amount`, "Amount remitted"), formatMoney(outcome.amountRemittedMinor, outcome.currency, locale) ?? notRecorded, outcome.amountRemittedMinor === null ? "muted" : undefined],
    [t(`${NS}.receipt_authority`, "Authority"), outcome.authority ?? notRecorded, outcome.authority ? undefined : "muted"],
    [t(`${NS}.receipt_recorded_at`, "Recorded"), formatDate(outcome.recordedAt, locale, true) ?? notRecorded],
    [t(`${NS}.receipt_late`, "Late filing"), lateText, outcome.late ? "warn" : "ok"],
  ];
  const print = () => printRecord({ title, lang: locale, sections: [{ paragraph: disclaimer }, { rows: rows.map(([label, value]) => [label, value]) }] });

  return (
    <KitDialog archetype="review" open onClose={onClose} labelledBy="filing-receipt-title">
      <DialogFrame as="div" titleId="filing-receipt-title" icon={ShieldCheck} tone="ok" onClose={onClose} closeLabel={t(`${NS}.close`, "Close")} title={title}
        subtitle={t(`${NS}.receipt_sub`, "{form} · {period}", { form: filing.formCode ?? notRecorded, period: filing.period ?? notRecorded })}
        headerExtra={<Pill tone={outcome.late ? "warn" : "ok"}>{outcome.late ? t(`${NS}.receipt_late`, "Late filing") : t(`${NS}.receipt_on_time`, "On time")}</Pill>}
        status={{ tone: "idle", text: t(`${NS}.receipt_foot`, "The printed copy is built only from the stored record.") }}
        actions={(
          <>
            <DialogButton onClick={onClose}>{t(`${NS}.close`, "Close")}</DialogButton>
            <DialogButton variant="primary" icon={Download} onClick={print}>{t(`${NS}.receipt_print`, "Print receipt")}</DialogButton>
          </>
        )}>
        <DialogBody>
          <DialogSection id="filing-receipt-facts" icon={ShieldCheck} tone="ok" title={t(`${NS}.receipt_evidence`, "What was filed")}>
            <FactList items={rows.map(([label, value, tone], index) => ({ id: `r${index}`, label, value, tone }))} label={title} />
          </DialogSection>
          <Callout tone="info">{disclaimer}</Callout>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
