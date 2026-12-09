"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import type { DialogTone } from "@/components/ui/dialog-kit";
import styles from "../ComplianceView.module.css";
import { NS, useT, type Translate } from "./api";
import type { GlLine } from "./types";
import local from "./ComplianceDialogs.module.css";

/** Shared parts of the GL posting popups: localized batch states and the journal lines table. */

const STATUS_FALLBACK: Record<string, string> = { draft: "Draft", queued: "Queued for ERP", posted: "Posted", reconciled: "Reconciled", failed: "Failed" };
const STATUS_TONE: Record<string, DialogTone> = { draft: "neutral", queued: "warn", posted: "info", reconciled: "ok", failed: "danger" };

export function glStatusLabel(t: Translate, status: string): string {
  return t(`${NS}.gl_status_${status}`, STATUS_FALLBACK[status] ?? status);
}

export function glStatusTone(status: string): DialogTone {
  return STATUS_TONE[status] ?? "neutral";
}

export function GlLinesTable({ lines, money }: { lines: readonly GlLine[]; money: (minor: number) => string }) {
  const { t } = useT();
  return (
    <PagedRows rows={lines}>{(pageRows, pager) => (
      <>
        <div className={`${styles.musterTableWrap} ${local.tableFill}`}>
          <table className={styles.musterTable}>
            <caption className={local.srOnly}>{t(`${NS}.gl_lines`, "Journal lines")}</caption>
            <thead>
              <tr>
                <th scope="col">{t(`${NS}.gl_col_account`, "Account & component")}</th>
                <th scope="col">{t(`${NS}.gl_col_cc`, "Cost centre")}</th>
                <th scope="col">{t(`${NS}.gl_col_type`, "Type")}</th>
                <th scope="col" className={local.amountCell}>{t(`${NS}.gl_col_amount`, "Amount")}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((line) => (
                <tr key={line.id}>
                  <td><strong>{line.accountCode}</strong><div className={styles.metaLine}>{t(`${NS}.gl_line_detail`, "{component} · {narration}", { component: line.componentCode, narration: line.narration })}</div></td>
                  <td>{line.costCentre ? <span className={styles.tagBlue}>{line.costCentre}</span> : <span className={styles.unavailable}>{t(`${NS}.not_recorded`, "Not recorded")}</span>}</td>
                  <td><span className={line.debitMinor > 0 ? styles.tagAmber : styles.tagGreen}>{line.debitMinor > 0 ? t(`${NS}.gl_debit`, "Debit") : t(`${NS}.gl_credit`, "Credit")}</span></td>
                  <td className={`${styles.boldCell} ${local.amountCell}`}>{money(line.debitMinor || line.creditMinor)}</td>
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
