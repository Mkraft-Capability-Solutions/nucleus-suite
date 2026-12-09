"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { downloadText } from "./client";
import { ErrorBox, StateLine } from "./Field";
import type { DemoT } from "./i18n";
import { formatCount, formatDateTime, reportFileName, reportJson, tableTotals } from "./report";
import { scopeLabel } from "./ReportView";
import type { DemoDataReport } from "./types";
import styles from "./DemoData.module.css";

export type BatchesState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; items: DemoDataReport[] };

export default function BatchesTable({ state, onReload, k, locale }: { state: BatchesState; onReload: () => void; k: DemoT; locale: string }) {
  return (
    <section className={styles.panel} aria-labelledby="demo-batches-title">
      <div className={styles.header}>
        <h2 id="demo-batches-title" className={styles.sectionTitle}>{k("batches_title")}</h2>
        <button type="button" className={styles.btnGhost} onClick={onReload} disabled={state.status === "loading"}>{k("action_refresh")}</button>
      </div>
      {state.status === "loading" && <StateLine tone="loading">{k("state_loading_batches")}</StateLine>}
      {state.status === "error" && <ErrorBox message={state.message} onRetry={onReload} retryLabel={k("action_retry")} />}
      {state.status === "ready" && state.items.length === 0 && <StateLine tone="empty">{k("empty_batches")}</StateLine>}
      {state.status === "ready" && state.items.length > 0 && (
        <PagedRows rows={state.items}>{(pageRows, pager) => (<><div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th scope="col">{k("col_batch")}</th><th scope="col">{k("col_mode")}</th><th scope="col">{k("col_scope")}</th><th scope="col">{k("col_actor")}</th><th scope="col">{k("col_finished")}</th>
                <th scope="col" className={styles.num}>{k("col_created")}</th><th scope="col" className={styles.num}>{k("col_deleted")}</th><th scope="col" className={styles.num}>{k("col_errors")}</th><th scope="col"><span className={styles.msg}>{k("col_report")}</span></th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((batch) => {
                const totals = tableTotals(batch.perTable);
                return (
                  <tr key={batch.batchId}>
                    <td className={styles.code}>{batch.batchId}</td>
                    <td>{batch.dryRun ? k("mode_with_dry_run", { mode: k(`mode_${batch.mode}`) }) : k(`mode_${batch.mode}`)}</td>
                    <td>{scopeLabel(batch, k)}</td>
                    <td>{batch.actor || k("value_not_available")}</td>
                    <td>{batch.finishedAt ? formatDateTime(batch.finishedAt, locale) : k("value_not_available")}</td>
                    <td className={styles.num}>{formatCount(totals.created, locale)}</td>
                    <td className={styles.num}>{formatCount(totals.deleted, locale)}</td>
                    <td className={styles.num}>{formatCount(batch.errors.length, locale)}</td>
                    <td><button type="button" className={styles.btnGhost} aria-label={k("aria_download_batch", { batch: batch.batchId })} onClick={() => downloadText(reportFileName(batch), reportJson(batch))}>{k("action_download")}</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>{pager}</>)}</PagedRows>
      )}
    </section>
  );
}
