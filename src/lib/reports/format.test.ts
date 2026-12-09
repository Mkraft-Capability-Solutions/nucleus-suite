import { describe, expect, it } from "vitest";
import { cellDisplay, cleanFilters, formatCell, formatMinutes, formatPeriod, humanizeCode, humanizeStatus, labelValueKey, pageCount, statusKey, titleCase } from "./format";
import { reportFiltersSchema, runReportSchema, saveViewSchema, type ReportColumn } from "./types";

const col = (key: string, type: ReportColumn["type"]): ReportColumn => ({ key, labelKey: `reports.columns.${key}`, type });

describe("report cell formatting", () => {
  it("reports a missing value as missing, never as 0 or a dash", () => {
    expect(formatCell(col("days", "number"), { days: null }, "en")).toEqual({ kind: "missing" });
    expect(formatCell(col("days", "number"), {}, "en")).toEqual({ kind: "missing" });
    expect(formatCell(col("name", "text"), { name: "" }, "en")).toEqual({ kind: "missing" });
    expect(formatCell(col("days", "number"), { days: 0 }, "en")).toEqual({ kind: "text", text: "0" });
  });

  it("formats numbers and dates by locale", () => {
    expect(formatCell(col("days", "number"), { days: 1234.5 }, "en")).toEqual({ kind: "text", text: "1,234.5" });
    expect(formatCell(col("days", "number"), { days: 1234.5 }, "de")).toEqual({ kind: "text", text: "1.234,5" });
    expect(formatCell(col("on", "date"), { on: "2026-12-09" }, "en")).toEqual({ kind: "text", text: "Dec 9, 2026" });
    expect(formatCell(col("on", "date"), { on: "not-a-date" }, "en")).toEqual({ kind: "text", text: "not-a-date" });
  });

  it("formats money with the row's currency, and minutes as hours and minutes", () => {
    const money = formatCell(col("net", "money"), { net: "1234.50", currency: "INR" }, "en");
    expect(money.kind).toBe("text");
    expect(money.kind === "text" && money.text).toContain("1,234.50");
    expect(formatCell(col("net", "money"), { net: "12.5" }, "en")).toEqual({ kind: "text", text: "12.50" });
    expect(formatMinutes("en", 90)).toMatch(/1\s?hr/);
    expect(formatMinutes("en", 45)).toMatch(/45\s?min/);
  });

  it("returns statuses and booleans for the table to localise", () => {
    expect(formatCell(col("status", "status"), { status: "on_notice" }, "en")).toEqual({ kind: "status", value: "on_notice" });
    expect(formatCell(col("deducted", "text"), { deducted: false }, "en")).toEqual({ kind: "boolean", value: false });
  });

  it("maps status values to locale keys and humanises unknown ones", () => {
    expect(statusKey("notice")).toBe("on_notice");
    expect(statusKey("On Leave")).toBe("on_leave");
    expect(statusKey("active")).toBe("active");
    expect(statusKey("on_probation")).toBeNull();
    expect(humanizeStatus("on_probation")).toBe("On probation");
  });

  it("keeps only the filters the member set and counts pages", () => {
    expect(cleanFilters({ period: " 2026-12 ", department: "", search: undefined })).toEqual({ period: "2026-12" });
    expect(pageCount(0, 25)).toBe(1);
    expect(pageCount(26, 25)).toBe(2);
    expect(pageCount(50, 25)).toBe(2);
  });
});

describe("report vocabularies and periods", () => {
  const t = (key: string, fallback?: string) => ({ "reports.values.statutory_head.pf": "Provident fund", "reports.statuses.present": "Present", "common.not_available": "Not available" } as Record<string, string>)[key] ?? fallback ?? key;

  it("renders YYYY-MM periods as month and year, never the raw code", () => {
    expect(formatPeriod("en", "2026-07")).toBe("Jul 2026");
    expect(formatPeriod("en", "2026-13")).toBeNull();
    expect(formatCell({ key: "month", labelKey: "x", type: "period" }, { month: "2026-07" }, "en")).toEqual({ kind: "text", text: "Jul 2026" });
  });

  it("resolves label sets through locale keys and humanises unnamed codes", () => {
    const head = { key: "head", labelKey: "x", type: "label", labelSet: "statutory_head" } as const;
    expect(labelValueKey("statutory_head", "PF")).toBe("reports.values.statutory_head.pf");
    expect(cellDisplay(head, { head: "pf" }, "en", t, "Not available")).toBe("Provident fund");
    expect(cellDisplay(head, { head: "lwf" }, "en", t, "Not available")).toBe("Lwf");
    expect(cellDisplay({ key: "s", labelKey: "x", type: "label", labelSet: "state" }, { s: "TAMIL NADU" }, "en", t, "-")).toBe("Tamil Nadu");
    expect(humanizeCode("leave.request_approved")).toBe("Leave › Request approved");
    expect(titleCase("KARNATAKA")).toBe("Karnataka");
  });

  it("gives exports the table's text: statuses, money, missing values", () => {
    expect(cellDisplay({ key: "status", labelKey: "x", type: "status" }, { status: "present" }, "en", t, "Not available")).toBe("Present");
    expect(cellDisplay({ key: "net", labelKey: "x", type: "money" }, { net: null, currency: "INR" }, "en", t, "Not available")).toBe("Not available");
    expect(cellDisplay({ key: "net", labelKey: "x", type: "money" }, { net: "1234.5", currency: "INR" }, "en", t, "-")).toContain("1,234.50");
  });
});

describe("report contract schemas", () => {
  it("rejects unknown filters, bad periods and inverted ranges", () => {
    expect(reportFiltersSchema.safeParse({ period: "2026-13" }).success).toBe(false);
    expect(reportFiltersSchema.safeParse({ unknown: "x" }).success).toBe(false);
    expect(reportFiltersSchema.safeParse({ from: "2026-12-10", to: "2026-12-01" }).success).toBe(false);
    expect(reportFiltersSchema.safeParse({ from: "2026-12-01", to: "2026-12-10", period: "2026-12" }).success).toBe(true);
  });

  it("defaults paging and bounds the page size", () => {
    expect(runReportSchema.parse({})).toEqual({ filters: {}, page: 1, pageSize: 25 });
    expect(runReportSchema.safeParse({ pageSize: 101 }).success).toBe(false);
    expect(runReportSchema.safeParse({ page: 0 }).success).toBe(false);
  });

  it("requires a bounded view name", () => {
    expect(saveViewSchema.safeParse({ reportId: "employee_master", name: "  ", filters: {} }).success).toBe(false);
    expect(saveViewSchema.safeParse({ reportId: "employee_master", name: "Plant 1", filters: { department: "Plant 1" } }).success).toBe(true);
  });
});
