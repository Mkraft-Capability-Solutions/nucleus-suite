"use client";

import { History } from "lucide-react";
import { PagedRows } from "@/components/Common/usePagedRows";
import NotAvailable from "@/components/Common/NotAvailable";
import { EmptyState, Timeline } from "@/components/ui/dialog-kit";
import styles from "../ContractWorkforceView.module.css";
import { NS, type AuditEntry, type Translate, type WorkerLog } from "./api";
import { auditActionLabel } from "./labels";

/** The per-worker comparison table and the audit trail of the reconciliation drilldown. */

export function WorkerLogTable({ t, rows, hrs }: { t: Translate; rows: WorkerLog[]; hrs: (value: number) => string }) {
  return (
    <PagedRows rows={rows}>{(pageRows, pager) => (
      <>
        <div className={styles.tableScroll}>
          <table className={styles.dataTable} aria-label={t(`${NS}.text_worker_table_caption`, "Billed hours against turnstile hours per worker")}>
            <thead>
              <tr>
                <th scope="col">{t(`${NS}.text_badge_id`, "Badge ID")}</th>
                <th scope="col">{t(`${NS}.text_contract_worker`, "Contract worker")}</th>
                <th scope="col">{t(`${NS}.text_col_trade`, "Trade / Role")}</th>
                <th scope="col">{t(`${NS}.text_agency_billed`, "Agency billed")}</th>
                <th scope="col">{t(`${NS}.text_biometric_turnstile`, "Biometric turnstile")}</th>
                <th scope="col">{t(`${NS}.text_variance`, "Variance")}</th>
                <th scope="col">{t(`${NS}.text_anomaly_analysis`, "Anomaly analysis")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 ? (
                <tr><td colSpan={7} className={styles.emptyCell}>{t(`${NS}.text_no_worker_logs`, "No workers are assigned to this contract, so there are no turnstile logs to compare.")}</td></tr>
              ) : pageRows.map((w) => (
                <tr key={w.id}>
                  <td>{w.workerCode || <NotAvailable />}</td>
                  <td><strong>{w.workerName || t(`${NS}.text_not_recorded`, "Not recorded")}</strong></td>
                  <td>{w.trade || t(`${NS}.text_not_recorded`, "Not recorded")}</td>
                  <td>{hrs(w.billedHours)}</td>
                  <td className={styles.boldCell}>{hrs(w.verifiedHours)}</td>
                  <td className={w.deltaHours > 0 ? styles.textRed : undefined}>{w.deltaHours > 0 ? t(`${NS}.text_hours_over`, "+{hours}", { hours: hrs(w.deltaHours) }) : hrs(w.deltaHours)}</td>
                  <td>
                    <span className={w.deltaHours > 0 ? styles.tagRed : styles.tagGreen}>
                      {w.deltaHours > 0 ? t(`${NS}.text_anomaly_over`, "Billed above gate") : w.deltaHours < 0 ? t(`${NS}.text_anomaly_under`, "Billed below gate") : t(`${NS}.text_anomaly_match`, "Matches gate")}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pager}
      </>
    )}</PagedRows>
  );
}

export function AuditTrail({ t, entries, formatDate }: { t: Translate; entries: AuditEntry[]; formatDate: (iso: string) => string }) {
  if (entries.length === 0) {
    return <EmptyState icon={History} title={t(`${NS}.text_audit_empty_title`, "No decisions yet")} body={t(`${NS}.text_audit_empty`, "No decisions have been recorded on this invoice yet.")} />;
  }
  return (
    <Timeline label={t(`${NS}.text_audit_trail`, "Audit trail")} items={entries.map((entry) => ({
      id: entry.id,
      state: "done" as const,
      title: auditActionLabel(t, entry.action),
      meta: entry.reason ? t(`${NS}.text_audit_meta`, "{date} · {reason}", { date: formatDate(entry.created_at), reason: entry.reason }) : formatDate(entry.created_at),
    }))} />
  );
}
