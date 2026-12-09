"use client";

import { useState } from "react";
import { BookOpenCheck, Database, Download, FileBraces, FileSpreadsheet, FileText, Rows3, Scale } from "lucide-react";
import { userErrorMessage } from "@/lib/errors/user-message";
import { DialogBody, DialogButton, DialogFrame, DialogSection, EmptyState, FactList, InlineError, KitDialog, Pill, StatTiles, SummaryHeadline } from "@/components/ui/dialog-kit";
import { NS, formatDate, formatMoney, formatNumber, useT } from "./api";
import { GlLinesTable, glStatusLabel, glStatusTone } from "./GlParts";
import type { GlBatch, GlExportFormat } from "./types";
import local from "./ComplianceDialogs.module.css";

/** Journal inspector: stored lines, and exports built + audited on the server (GET .../gl-dispatch/{id}/export). */

const FORMATS = [
  { id: "sap_idoc", icon: FileText, key: "gl_export_sap", label: "Export SAP IDoc (FIDCCP02)" },
  { id: "netsuite_csv", icon: FileSpreadsheet, key: "gl_export_netsuite", label: "Export NetSuite CSV" },
  { id: "tally_xml", icon: Database, key: "gl_export_tally", label: "Export Tally Prime XML" },
  { id: "palbon_json", icon: FileBraces, key: "gl_export_palbon", label: "Export PALBON Suites journal (JSON)" },
] as const satisfies ReadonlyArray<{ id: GlExportFormat; icon: unknown; key: string; label: string }>;

export default function GlBatchDialog({ batch, onClose }: { batch: GlBatch; onClose: () => void }) {
  const { t, locale } = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const money = (minor: number) => formatMoney(minor, batch.currency, locale) ?? t(`${NS}.not_available`, "Not available");
  const nr = t(`${NS}.not_recorded`, "Not recorded");

  const download = async (format: GlExportFormat) => {
    setBusy(format);
    setError(null);
    try {
      const response = await fetch(`/api/v1/compliance/gl-dispatch/${encodeURIComponent(batch.id)}/export?format=${format}`, { cache: "no-store" });
      if (!response.ok) {
        throw Object.assign(new Error("request failed"), { status: response.status });
      }
      const blob = await response.blob();
      const name = /filename="([^"]+)"/.exec(response.headers.get("content-disposition") ?? "")?.[1] ?? `gl-${batch.id}`;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(userErrorMessage(e));
    } finally {
      setBusy(null);
    }
  };

  const totals = t(`${NS}.gl_totals`, "Debits {debit} · Credits {credit} · Δ {variance}", { debit: money(batch.lineDebitMinor), credit: money(batch.lineCreditMinor), variance: money(batch.varianceMinor) });
  const aside = (
    <>
      <SummaryHeadline eyebrow={t(`${NS}.gl_col_variance`, "Variance (Δ)")} value={money(batch.varianceMinor)}
        pill={<Pill tone={batch.balanced ? "ok" : "danger"}>{batch.balanced ? t(`${NS}.gl_is_balanced`, "Balanced") : t(`${NS}.gl_not_balanced`, "Not balanced")}</Pill>}
        caption={totals} />
      <StatTiles items={[
        { id: "dr", label: t(`${NS}.gl_debit`, "Debit"), value: money(batch.lineDebitMinor), icon: Scale, tone: "warn" },
        { id: "cr", label: t(`${NS}.gl_credit`, "Credit"), value: money(batch.lineCreditMinor), icon: Scale, tone: "ok" },
        { id: "lines", label: t(`${NS}.gl_lines`, "Journal lines"), value: formatNumber(batch.lines.length, locale), icon: Rows3, tone: "info" },
      ]} />
      <FactList label={t(`${NS}.gl_batch_facts`, "Batch")} items={[
        { id: "period", label: t(`${NS}.gl_col_period`, "Period & target ERP"), value: t(`${NS}.gl_period_target`, "{period} · {erp}", { period: batch.period ?? nr, erp: batch.connector ?? t(`${NS}.gl_no_connector`, "No connection linked") }) },
        { id: "created", label: t(`${NS}.gl_created`, "Created"), value: formatDate(batch.createdAt, locale) ?? nr, tone: batch.createdAt ? undefined : "muted" },
        { id: "posted", label: t(`${NS}.gl_posted_at`, "Posted"), value: formatDate(batch.postedAt, locale, true) ?? nr, tone: batch.postedAt ? undefined : "muted" },
        { id: "ack", label: t(`${NS}.gl_col_ack`, "ERP acknowledgement"), value: batch.acknowledgementRef ?? t(`${NS}.gl_ack_pending`, "Awaiting acknowledgement"), tone: batch.acknowledgementRef ? "ok" : "muted" },
      ]} />
      <DialogSection id="gl-export-head" icon={Download} tone="info" title={t(`${NS}.gl_export_head`, "Export the journal")}
        description={t(`${NS}.gl_export_hint`, "Each file is built and audited on the server from the stored lines.")}>
        <div className={local.exportGrid}>
          {FORMATS.map((f) => (
            <DialogButton key={f.id} icon={f.icon} busy={busy === f.id} onClick={() => void download(f.id)} disabled={busy !== null || batch.lines.length === 0}>
              {busy === f.id ? t(`${NS}.gl_exporting`, "Preparing…") : t(`${NS}.${f.key}`, f.label)}
            </DialogButton>
          ))}
        </div>
        {error && <InlineError message={error} />}
      </DialogSection>
    </>
  );

  return (
    <KitDialog archetype="viewer" open onClose={onClose} labelledBy="gl-batch-title">
      <DialogFrame as="div" titleId="gl-batch-title" icon={BookOpenCheck} hue={5} onClose={onClose} closeLabel={t(`${NS}.close`, "Close")}
        title={t(`${NS}.gl_journal_title`, "General ledger journal: {period}", { period: batch.period ?? batch.id })}
        subtitle={t(`${NS}.gl_target`, "Target ERP: {name}", { name: batch.connector ?? t(`${NS}.gl_no_connector`, "No connection linked") })}
        headerExtra={<Pill tone={glStatusTone(batch.status)}>{glStatusLabel(t, batch.status)}</Pill>}
        status={batch.balanced
          ? { tone: "ready", text: t(`${NS}.gl_foot_balanced`, "Debits equal credits on the stored lines.") }
          : { tone: "warn", text: t(`${NS}.gl_foot_unbalanced`, "Debits and credits differ by {amount}.", { amount: money(batch.varianceMinor) }) }}
        actions={<DialogButton onClick={onClose}>{t(`${NS}.close`, "Close")}</DialogButton>}>
        <DialogBody aside={aside} asideLabel={t(`${NS}.gl_batch_facts`, "Batch")} asideWidth="lg">
          {batch.lines.length === 0
            ? <EmptyState icon={Rows3} title={t(`${NS}.gl_no_lines`, "This batch has no journal lines.")} />
            : <GlLinesTable lines={batch.lines} money={money} />}
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}
