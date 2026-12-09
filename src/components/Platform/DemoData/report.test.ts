import { describe, expect, it } from "vitest";
import { asReport, currencyTotals, deletionRows, formatMinor, minorDigits, reportFileName, reportJson, sortCurrencies, tableTotals } from "./report";

const rows = [
  { table: "employees", created: 10, deleted: 0, skipped: 1 },
  { table: "payslips", created: 0, deleted: 30, skipped: 0 },
  { table: "attendance_days", created: 0, deleted: 30, skipped: 2, reason: "locked" },
];

describe("report helpers", () => {
  it("totals per-table counts", () => {
    expect(tableTotals(rows)).toEqual({ created: 10, deleted: 60, skipped: 3 });
  });
  it("lists deletions largest first with a stable tie-break", () => {
    expect(deletionRows(rows).map((r) => r.table)).toEqual(["attendance_days", "payslips"]);
  });
  it("uses Intl minor units", () => {
    expect(minorDigits("INR")).toBe(2);
    expect(minorDigits("JPY")).toBe(0);
    expect(formatMinor(123456, "USD", "en-US")).toBe("$1,234.56");
    expect(formatMinor(5000, "JPY", "en-US")).toBe("¥5,000");
  });
  it("sums headcount and group-currency payroll only", () => {
    const currencies = [
      { currency: "USD", headcount: 5, monthlyPayrollMinor: 100, groupCurrencyMinor: 8300 },
      { currency: "INR", headcount: 20, monthlyPayrollMinor: 5000, groupCurrencyMinor: 5000 },
    ];
    expect(currencyTotals(currencies)).toEqual({ headcount: 25, groupCurrencyMinor: 13300 });
    expect(sortCurrencies(currencies).map((c) => c.currency)).toEqual(["INR", "USD"]);
  });
  it("names and serialises the download", () => {
    expect(reportFileName({ batchId: "b/1", mode: "clean-demo", dryRun: true })).toBe("demo-data-clean-demo-dry-run-b-1.json");
    const report = asReport({ batchId: "b1", perTable: [] });
    expect(report).not.toBeNull();
    expect(JSON.parse(reportJson(report!))).toMatchObject({ batchId: "b1", warnings: [], errors: [] });
  });
  it("accepts bare and enveloped reports and rejects junk", () => {
    expect(asReport({ data: { batchId: "x", perTable: [], scope: { kind: "all" } } })?.scope).toEqual({ kind: "all" });
    expect(asReport({ batchId: 1 })).toBeNull();
    expect(asReport(null)).toBeNull();
  });
});
