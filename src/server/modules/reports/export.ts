import "server-only";

import * as XLSX from "xlsx";
import { csvCell } from "@/utils/csv";
import { renderPdf } from "@/lib/documents/simple-pdf";
import type { ReportCell, ReportColumn, ReportExportFormat, ReportRow } from "@/lib/reports/types";

/**
 * File renderers for report exports. Pure functions over already-authorised, already-scoped rows: header text is the
 * caller's localized column labels. CSV neutralises spreadsheet formulas (csvCell) and keeps machine values (ISO dates,
 * plain numbers) except vocabulary columns (status, labels, yes/no), which carry their localized text. XLSX keeps numbers
 * and money as typed numbers and renders every other cell as the table shows it; the PDF (dependency-free record writer,
 * label / value rows, Latin-1 text) uses the table's text throughout and carries the first column as the row label.
 */

export type ExportFile = { body: Uint8Array | string; contentType: string; extension: string };

/** The table's display text for one cell (locale, labels and missing marker applied by the caller). */
export type CellDisplay = (column: ReportColumn, row: ReportRow) => string;

const text = (value: ReportCell): string => (value === null || value === undefined ? "" : String(value));
const rawDisplay: CellDisplay = (column, row) => text(row[column.key] ?? null);
const VOCABULARY = new Set<ReportColumn["type"]>(["status", "label"]);
const NUMERIC = new Set<ReportColumn["type"]>(["number", "money"]);

export function toCsv(columns: readonly ReportColumn[], labels: Record<string, string>, rows: readonly ReportRow[], display: CellDisplay = rawDisplay): string {
  const header = columns.map((column) => csvCell(labels[column.key] ?? column.key)).join(",");
  const body = rows.map((row) => columns.map((column) => {
    const value = row[column.key];
    if (typeof value === "number") return String(value);
    const vocabulary = (VOCABULARY.has(column.type) || typeof value === "boolean") && value !== null && value !== undefined && value !== "";
    return csvCell(vocabulary ? display(column, row) : text(value ?? null));
  }).join(","));
  return `﻿${[header, ...body].join("\r\n")}`;
}

function xlsxCell(column: ReportColumn, row: ReportRow, display: CellDisplay): ReportCell {
  const value = row[column.key] ?? null;
  if (NUMERIC.has(column.type) && value !== null && value !== "" && Number.isFinite(Number(value))) return Number(value);
  if (value === null || value === "") return null;
  return display(column, row);
}

export function toXlsx(columns: readonly ReportColumn[], labels: Record<string, string>, rows: readonly ReportRow[], sheetName: string, display: CellDisplay = rawDisplay): Uint8Array {
  const matrix: ReportCell[][] = [
    columns.map((column) => labels[column.key] ?? column.key),
    ...rows.map((row) => columns.map((column) => xlsxCell(column, row, display))),
  ];
  const sheet = XLSX.utils.aoa_to_sheet(matrix);
  // Money keeps two decimals and digit grouping; the currency is its own column.
  columns.forEach((column, index) => {
    if (column.type !== "money") return;
    for (let r = 1; r <= rows.length; r += 1) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c: index })] as XLSX.CellObject | undefined;
      if (cell && cell.t === "n") cell.z = "#,##0.00";
    }
  });
  sheet["!cols"] = columns.map((column, index) => ({ wch: Math.min(48, Math.max(10, ...matrix.map((line) => text(line[index] ?? null).length + 2))) }));

  const book = XLSX.utils.book_new();
  // Excel limits a sheet name to 31 characters and forbids : \ / ? * [ ]
  XLSX.utils.book_append_sheet(book, sheet, sheetName.replace(/[:\\/?*[\]]/g, " ").slice(0, 31) || "Report");
  return new Uint8Array(XLSX.write(book, { type: "array", bookType: "xlsx" }) as ArrayBuffer);
}

export function toPdf(columns: readonly ReportColumn[], labels: Record<string, string>, rows: readonly ReportRow[], args: { title: string; subtitle: string; footer: string }, display: CellDisplay = rawDisplay): Uint8Array {
  const [first, ...rest] = columns;
  return renderPdf({
    heading: args.title,
    subheading: args.subtitle,
    footer: args.footer,
    lines: rows.map((row) => ({
      label: first ? display(first, row) : "",
      value: rest.map((column) => `${labels[column.key] ?? column.key}: ${display(column, row)}`).join("  |  "),
    })),
  });
}

export type ExportArgs = { columns: readonly ReportColumn[]; labels: Record<string, string>; rows: readonly ReportRow[]; title: string; subtitle: string; footer: string; display?: CellDisplay };

export function renderExport(format: ReportExportFormat, args: ExportArgs): ExportFile {
  const display = args.display ?? rawDisplay;
  switch (format) {
    case "csv": return { body: toCsv(args.columns, args.labels, args.rows, display), contentType: "text/csv; charset=utf-8", extension: "csv" };
    case "xlsx": return { body: toXlsx(args.columns, args.labels, args.rows, args.title, display), contentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", extension: "xlsx" };
    case "pdf": return { body: toPdf(args.columns, args.labels, args.rows, args, display), contentType: "application/pdf", extension: "pdf" };
    default: {
      const unreachable: never = format;
      throw new Error(`Unsupported export format ${String(unreachable)}`);
    }
  }
}
