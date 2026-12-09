"use client";

import { PagedRows } from "@/components/Common/usePagedRows";
import { useMemo, useState } from "react";
import { useTranslation } from "@/context/I18nContext";
import { downloadCSV, downloadPrintableDocument, downloadXLSX } from "@/utils/exportUtils";
import styles from "./ChatTable.module.css";

/** The table shape the assistant's ledger tools return (see src/server/ai/nucleus/ledger-tools.ts). */
export type ChatTableData = {
  title: string;
  /** Key in the `assistant` locale namespace; `title` is the English fallback. */
  titleKey?: string;
  columns: Array<{ key: string; label: string; labelKey?: string; kind?: "text" | "money" | "date" | "number" | "status" }>;
  rows: Array<Record<string, unknown>>;
  total: number;
  shown: number;
  origin: string;
  currency?: string;
};

export function isChatTable(value: unknown): value is ChatTableData {
  const v = value as ChatTableData | null;
  return Boolean(v && typeof v === "object" && Array.isArray(v.columns) && Array.isArray(v.rows) && typeof v.title === "string");
}

const STATUS_TONE: Record<string, string> = { approved: "ok", active: "ok", paid: "ok", published: "ok", finalized: "ok", settled: "ok", pending: "pending", submitted: "pending", draft: "pending", rejected: "flag", cancelled: "flag", overdue: "flag" };

/** A sortable, accessible table for assistant results: locale-formatted money and dates, status chips, source and count. */
export function ChatTable({ table }: { table: ChatTableData }) {
  const { t, locale } = useTranslation() as { t: (key: string, fallback: string, params?: Record<string, unknown>) => string; locale?: string };
  const lang = locale || "en-IN";
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const money = useMemo(() => new Intl.NumberFormat(lang, { style: "currency", currency: table.currency ?? "INR", maximumFractionDigits: 2 }), [lang, table.currency]);
  const date = useMemo(() => new Intl.DateTimeFormat(lang, { dateStyle: "medium" }), [lang]);
  const number = useMemo(() => new Intl.NumberFormat(lang), [lang]);
  const title = table.titleKey ? t(`assistant.${table.titleKey}`, table.title) : table.title;
  const label = (column: ChatTableData["columns"][number]) => (column.labelKey ? t(`assistant.${column.labelKey}`, column.label) : column.label);

  const rows = useMemo(() => {
    if (!sort) return table.rows;
    return [...table.rows].sort((a, b) => {
      const x = a[sort.key]; const y = b[sort.key];
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x ?? "").localeCompare(String(y ?? ""), lang)) * sort.dir;
    });
  }, [table.rows, sort, lang]);

  const cell = (kind: string | undefined, value: unknown) => {
    if (value === null || value === undefined || value === "") return t("common.not_available", "Not available");
    if (kind === "money" && typeof value === "number") return money.format(value / 100);
    if (kind === "number" && typeof value === "number") return number.format(value);
    if (kind === "date" && typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value)) return date.format(new Date(`${value.slice(0, 10)}T00:00:00`));
    if (kind === "status") return <span className={`${styles.status} ${styles[STATUS_TONE[String(value).toLowerCase()] ?? "neutral"] ?? ""}`}>{String(value).replace(/_/g, " ")}</span>;
    return String(value);
  };

  /** Export exactly what the table shows: every row, formatted values, in the current sort order. */
  const exportAs = (format: "csv" | "xlsx" | "pdf") => {
    const headers = table.columns.map(label);
    const data = rows.map((row) => table.columns.map((column) => {
      const value = row[column.key];
      if (value === null || value === undefined || value === "") return "";
      if (column.kind === "money" && typeof value === "number") return format === "pdf" ? money.format(value / 100) : value / 100;
      if (column.kind === "status") return String(value).replace(/_/g, " ");
      return format === "pdf" && typeof value === "number" ? number.format(value) : (value as string | number);
    }));
    const file = title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 80) || "report";
    if (format === "csv") downloadCSV(file, headers, data);
    else if (format === "xlsx") downloadXLSX(`${file}.xlsx`, headers, data, title.slice(0, 31));
    else downloadPrintableDocument(title, { [t("components.AI.ChatTable.label_source", "Source")]: table.origin }, headers, data);
  };

  return (
    <figure className={styles.wrap}>
      <figcaption className={styles.caption}>
        <span className={styles.title}>{title}</span>
        <span className={styles.count}>{t("components.AI.ChatTable.text_count", "Showing {shown} of {total}", { shown: table.shown, total: table.total })}</span>
      </figcaption>
      {rows.length === 0 ? (
        <p className={styles.empty}>{t("components.AI.ChatTable.text_empty", "No records matched.")}</p>
      ) : (
        <PagedRows rows={rows}>{(pageRows, pager) => (<><div className={styles.scroll} role="region" aria-label={title} tabIndex={0}>
          <table className={styles.table}>
            <thead>
              <tr>
                {table.columns.map((column) => (
                  <th key={column.key} scope="col" aria-sort={sort?.key === column.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"} className={column.kind === "money" || column.kind === "number" ? styles.numeric : undefined}>
                    <button type="button" className={styles.sortButton} onClick={() => setSort((s) => (s?.key === column.key ? { key: column.key, dir: s.dir === 1 ? -1 : 1 } : { key: column.key, dir: 1 }))}>
                      {label(column)}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {pageRows.map((row, index) => (
                <tr key={index}>
                  {table.columns.map((column) => (
                    <td key={column.key} className={column.kind === "money" || column.kind === "number" ? styles.numeric : undefined}>{cell(column.kind, row[column.key])}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>{pager}</>)}</PagedRows>
      )}
      {rows.length > 0 && (
        <div className={styles.exports} role="group" aria-label={t("components.AI.ChatTable.label_export", "Export")}>
          <span className={styles.exportLabel}>{t("components.AI.ChatTable.label_export", "Export")}</span>
          <button type="button" className={styles.exportButton} onClick={() => exportAs("csv")}>{t("components.AI.ChatTable.button_csv", "CSV")}</button>
          <button type="button" className={styles.exportButton} onClick={() => exportAs("xlsx")}>{t("components.AI.ChatTable.button_excel", "Excel")}</button>
          <button type="button" className={styles.exportButton} onClick={() => exportAs("pdf")}>{t("components.AI.ChatTable.button_pdf", "PDF")}</button>
        </div>
      )}
      <p className={styles.origin}>{t("components.AI.ChatTable.text_origin", "Source: {origin}", { origin: table.origin })}</p>
    </figure>
  );
}

export default ChatTable;
