"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { useState } from "react";
import { BookOpenCheck, CheckCircle2, Download } from "lucide-react";
import { DialogBody, DialogFrame, DialogSection, KitDialog } from "@/components/ui/dialog-kit";
import { decimalAmount, downloadText, formatMoney, formatPeriod, useResource, type ResourceHandle } from "./payroll-client";
import { DataState, NS, Notice, usePayrollT } from "./PayrollParts";
import { runTypeLabel } from "./payroll-labels";
import type { JournalView, LegalEntity, PayrollRun } from "./payroll-types";
import { FilledField } from "@/components/Common/FilledField";
import styles from "../PayrollView.module.css";

/**
 * Balanced salary journal for one run, from GET /api/v1/payroll-runs/:id/journal
 * (payroll.accounting.read). The Tally export is built from those journal lines,
 * so the file always equals what is on screen; a blocked journal (unmapped
 * components) cannot be exported.
 */

function xml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[char] ?? char);
}

export function buildTallyXml(journal: JournalView, currency: string, entityName: (id: string) => string): string {
  const vouchers = journal.journals.map((entry, index) => {
    const lines = entry.lines.map((line) => {
      const debit = line.debitMinor > 0;
      const minor = debit ? line.debitMinor : line.creditMinor;
      const amount = decimalAmount(debit ? -minor : minor, currency);
      return `            <ALLLEDGERENTRIES.LIST>
              <LEDGERNAME>${xml(`${line.accountCode} ${line.accountName}`)}</LEDGERNAME>
              <ISDEEMEDPOSITIVE>${debit ? "Yes" : "No"}</ISDEEMEDPOSITIVE>
              <AMOUNT>${amount}</AMOUNT>
            </ALLLEDGERENTRIES.LIST>`;
    }).join("\n");
    return `        <TALLYMESSAGE xmlns:UDF="TallyUDF">
          <VOUCHER VCHTYPE="Journal" ACTION="Create">
            <DATE>${journal.asOf.replace(/-/g, "")}</DATE>
            <NARRATION>${xml(`Payroll journal ${journal.period} ${journal.runType} - ${entityName(entry.legalEntityId)}`)}</NARRATION>
            <VOUCHERNUMBER>${xml(`SAL-${journal.period.replace("-", "")}-${String(index + 1).padStart(3, "0")}`)}</VOUCHERNUMBER>
${lines}
          </VOUCHER>
        </TALLYMESSAGE>`;
  }).join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<ENVELOPE>
  <HEADER><TALLYREQUEST>Import Data</TALLYREQUEST></HEADER>
  <BODY>
    <IMPORTDATA>
      <REQUESTDESC><REPORTNAME>Vouchers</REPORTNAME></REQUESTDESC>
      <REQUESTDATA>
${vouchers}
      </REQUESTDATA>
    </IMPORTDATA>
  </BODY>
</ENVELOPE>
`;
}

export default function SalaryJournalModal({ runs, entities, onClose, notify }: {
  runs: ResourceHandle<PayrollRun[]>;
  entities: LegalEntity[];
  onClose: () => void;
  notify: (title: string, message: string, tone: "success" | "error" | "info") => void;
}) {
  const { t } = usePayrollT();
  const title = t(NS, "text_journal_title");

  return (
    <KitDialog archetype="viewer" open onClose={onClose} labelledBy="journal-title">
      <DialogFrame as="div" titleId="journal-title" icon={BookOpenCheck} hue={6} title={title} onClose={onClose} closeLabel={t(NS, "text_close")}
        subtitle={t(`${NS}.text_journal_viewer_sub`, "Balanced debit and credit lines per legal entity; the Tally file equals what is shown.")}>
        <DialogBody>
          <DialogSection id="journal-s1" icon={BookOpenCheck} hue={6} title={t(NS, "text_journal_run")}>
            <DataState resource={runs.state} onRetry={runs.reload} isEmpty={(rows) => rows.length === 0} emptyText={t(NS, "text_no_runs")}>
              {(rows) => <JournalBody runs={rows} entities={entities} title={title} onClose={onClose} notify={notify} />}
            </DataState>
          </DialogSection>
        </DialogBody>
      </DialogFrame>
    </KitDialog>
  );
}

function JournalBody({ runs, entities, title, onClose, notify }: {
  runs: PayrollRun[];
  entities: LegalEntity[];
  title: string;
  onClose: () => void;
  notify: (title: string, message: string, tone: "success" | "error" | "info") => void;
}) {
  const { t, locale } = usePayrollT();
  const [runId, setRunId] = useState(runs[0]?.id ?? "");
  const journal = useResource<JournalView>(runId ? `/api/v1/payroll-runs/${encodeURIComponent(runId)}/journal` : null);
  const run = runs.find((item) => item.id === runId) ?? null;
  const currency = run?.currency ?? "";
  const entityName = (id: string) => entities.find((entity) => entity.id === id)?.legal_name ?? id;

  const exportTally = (data: JournalView) => {
    downloadText(`Salary_Journal_${data.period}_Tally.xml`, buildTallyXml(data, currency, entityName), "application/xml");
    notify(title, t(NS, "text_tally_exported", { period: formatPeriod(data.period, locale) ?? data.period }), "success");
  };

  return (
    <>
              <FilledField as="select" id="journal-run" label={t(NS, "text_journal_run")} value={runId} onChange={(event) => setRunId(event.target.value)}
                hint={run ? t(NS, "text_journal_sub", { period: formatPeriod(run.period, locale) ?? run.period, type: runTypeLabel(t, run.scope) }) : undefined}>
                {runs.map((item) => <option key={item.id} value={item.id}>{`${formatPeriod(item.period, locale) ?? item.period} · ${runTypeLabel(t, item.scope)}`}</option>)}
              </FilledField>
              <DataState resource={journal.state} onRetry={journal.reload}>
                {(data) => data.blocked ? (
                  <Notice tone="error">
                    {t(NS, "text_journal_blocked", { codes: data.unmapped.map((item) => item.componentCode).join(", ") })}
                  </Notice>
                ) : (
                  <>
                    <Notice tone={data.balanced ? "ok" : "error"}>
                      <CheckCircle2 size={16} aria-hidden="true" />{" "}
                      {data.balanced
                        ? t(NS, "text_journal_balanced", { residual: formatMoney(data.residualMinor, currency, locale) })
                        : t(NS, "text_journal_unbalanced", { residual: formatMoney(data.residualMinor, currency, locale) })}
                    </Notice>
                    {data.journals.length === 0 ? (
                      <div className={styles.stateBox} role="note">{t(NS, "text_journal_empty")}</div>
                    ) : (
                      <PagedRows rows={data.journals.flatMap((entry) => entry.lines.map((line, index) => ({ entry, line, index })))}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
                        <table className={styles.dataTable}>
                          <thead>
                            <tr>
                              <th scope="col">{t(NS, "text_gl_account")}</th>
                              <th scope="col">{t(NS, "text_entity")}</th>
                              <th scope="col">{t(NS, "text_debit")}</th>
                              <th scope="col">{t(NS, "text_credit")}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {pageRows.map(({ entry, line, index }) => (
                              <tr key={`${entry.legalEntityId}-${line.accountCode}-${line.componentCode ?? ""}-${index}`}>
                                <td><strong>{line.accountCode}</strong> {line.accountName}{line.componentCode ? <div className={styles.micro}>{line.componentCode}</div> : null}</td>
                                <td>{entityName(entry.legalEntityId)}</td>
                                <td className={styles.numeric}>{line.debitMinor > 0 ? formatMoney(line.debitMinor, currency, locale) : t("common.not_available", "Not available")}</td>
                                <td className={styles.numeric}>{line.creditMinor > 0 ? formatMoney(line.creditMinor, currency, locale) : t("common.not_available", "Not available")}</td>
                              </tr>
                            ))}
                            <tr>
                              <td colSpan={2}><strong>{t(NS, "text_journal_total")}</strong></td>
                              <td className={styles.numeric}><strong>{formatMoney(data.totalDebitMinor, currency, locale)}</strong></td>
                              <td className={styles.numeric}><strong>{formatMoney(data.totalCreditMinor, currency, locale)}</strong></td>
                            </tr>
                          </tbody>
                        </table>
                      </div>{pager}</>)}</PagedRows>
                    )}
                    <div className={styles.row}>
                      <button type="button" className={styles.btnSecondary} onClick={onClose}>{t(NS, "text_close")}</button>
                      <button type="button" className={styles.btnPrimary} disabled={!data.balanced || data.journals.length === 0} onClick={() => exportTally(data)}>
                        <Download size={14} aria-hidden="true" />{t(NS, "text_export_tally")}
                      </button>
                    </div>
                  </>
                )}
              </DataState>
    </>
  );
}
