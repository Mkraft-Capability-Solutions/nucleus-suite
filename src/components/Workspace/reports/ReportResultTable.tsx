"use client";

import { useTranslation } from "@/context/I18nContext";
import { formatCell, labelFallback, labelValueKey, statusKey, statusLabel } from "@/lib/reports/format";
import type { ReportColumn, ReportRow } from "@/lib/reports/types";
import { missingLabel } from "@/lib/display/missing";
import styles from "./ReportsView.module.css";

type Props = { columns: readonly ReportColumn[]; rows: readonly ReportRow[]; caption: string };

const NUMERIC = new Set(["number", "minutes", "money"]);
const STATUS_TONE: Readonly<Record<string, string>> = {
  active: styles.toneOk, published: styles.toneOk, viewed: styles.toneOk, filed: styles.toneOk, present: styles.toneOk, approved: styles.toneOk,
  pending: styles.tonePending, on_notice: styles.tonePending, pending_approval: styles.tonePending, half_day: styles.tonePending, draft: styles.tonePending,
  generated: styles.toneInfo, on_leave: styles.toneInfo, leave: styles.toneInfo, holiday: styles.toneInfo,
  late: styles.toneFlag, resigned: styles.toneFlag, absent: styles.toneFlag, rejected: styles.toneFlag,
  separated: styles.toneNeutral, archived: styles.toneNeutral, rest_day: styles.toneNeutral, inactive: styles.toneNeutral,
};

/** The result grid: locale-formatted cells, honest "not available" for empty values, localised status badges. */
export default function ReportResultTable({ columns, rows, caption }: Props) {
  const { t, locale } = useTranslation();
  const missing = missingLabel(t);
  return (
    <div className={styles.tableWrap} tabIndex={0} role="region" aria-label={caption}>
      <table className={styles.table}>
        <caption className={styles.srOnly}>{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key} scope="col" className={NUMERIC.has(column.type) ? styles.num : undefined}>{t(column.labelKey)}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {columns.map((column) => {
                const cell = formatCell(column, row, locale);
                const numeric = NUMERIC.has(column.type);
                if (cell.kind === "missing") return <td key={column.key} className={`${styles.missing} ${numeric ? styles.num : ""}`}>{missing}</td>;
                if (cell.kind === "boolean") return <td key={column.key}>{t(cell.value ? "reports.run.yes" : "reports.run.no")}</td>;
                if (cell.kind === "status") {
                  const key = statusKey(cell.value);
                  return (
                    <td key={column.key}>
                      <span className={`${styles.badge} ${(key && STATUS_TONE[key]) || styles.toneNeutral}`}>{statusLabel(cell.value, t)}</span>
                    </td>
                  );
                }
                if (cell.kind === "label") return <td key={column.key}>{t(labelValueKey(cell.set, cell.value), labelFallback(cell.set, cell.value))}</td>;
                return <td key={column.key} className={numeric ? styles.num : column.type === "date" || column.type === "datetime" || column.type === "period" ? styles.nowrap : undefined}>{cell.text}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
