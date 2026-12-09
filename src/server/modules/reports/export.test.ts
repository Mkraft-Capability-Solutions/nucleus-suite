import * as XLSX from "xlsx";
import { describe, expect, it, vi } from "vitest";
import type { ReportColumn, ReportRow } from "@/lib/reports/types";

vi.mock("server-only", () => ({}));

const { renderExport, toCsv, toXlsx } = await import("./export");

const columns: ReportColumn[] = [
  { key: "employee_name", labelKey: "reports.columns.employee_name", type: "text" },
  { key: "days", labelKey: "reports.columns.days", type: "number" },
  { key: "note", labelKey: "reports.columns.reason", type: "text" },
];
const labels = { employee_name: "Employee", days: "Days", note: "Reason" };
const rows: ReportRow[] = [
  { employee_name: "Asha, Rao", days: 2.5, note: "=HYPERLINK(\"x\")" },
  { employee_name: "Ben", days: 0, note: null },
];

describe("report exports", () => {
  it("writes RFC 4180 CSV with localized headers, quoted text and neutralised formulas", () => {
    const csv = toCsv(columns, labels, rows).replace(/^﻿/, "").split("\r\n");
    expect(csv[0]).toBe('"Employee","Days","Reason"');
    expect(csv[1]).toBe('"Asha, Rao",2.5,"\'=HYPERLINK(""x"")"');
    expect(csv[2]).toBe('"Ben",0,""');
  });

  it("writes an XLSX workbook whose first sheet carries the headers and typed numbers", () => {
    const book = XLSX.read(toXlsx(columns, labels, rows, "Leave: by/type?"), { type: "array" });
    expect(book.SheetNames[0]).toBe("Leave  by type ");
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[book.SheetNames[0] as string] as XLSX.WorkSheet, { header: 1 });
    expect(matrix[0]).toEqual(["Employee", "Days", "Reason"]);
    expect(matrix[1]?.[1]).toBe(2.5);
  });

  it("writes a PDF and picks the content type and extension per format", () => {
    const args = { columns, labels, rows, title: "Leave", subtitle: "Generated", footer: "Confidential" };
    const pdf = renderExport("pdf", args);
    expect(pdf.contentType).toBe("application/pdf");
    expect(pdf.extension).toBe("pdf");
    expect(Buffer.from(pdf.body as Uint8Array).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(renderExport("csv", args).contentType).toContain("text/csv");
    expect(renderExport("xlsx", args).extension).toBe("xlsx");
  });
});
