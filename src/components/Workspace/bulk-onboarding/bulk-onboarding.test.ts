import { describe, expect, it } from "vitest";
import { MAX_CSV_BYTES, checkCsvFile, formatBytes, outcomeOf, railState, type BulkImportResult } from "./bulk-onboarding";

describe("bulk onboarding wizard rules", () => {
  it("accepts a CSV and refuses other types, empty and oversized files", () => {
    expect(checkCsvFile({ name: "people.csv", type: "text/csv", size: 120 })).toBeNull();
    expect(checkCsvFile({ name: "people.CSV", type: "application/vnd.ms-excel", size: 120 })).toBeNull();
    expect(checkCsvFile({ name: "people.xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", size: 120 })).toBe("type");
    expect(checkCsvFile({ name: "people.csv", type: "image/png", size: 120 })).toBe("type");
    expect(checkCsvFile({ name: "people.csv", type: "text/csv", size: 0 })).toBe("empty");
    expect(checkCsvFile({ name: "people.csv", type: "text/csv", size: MAX_CSV_BYTES + 1 })).toBe("size");
  });

  it("marks earlier steps done, the current one current and later ones todo", () => {
    expect(railState("upload", "map")).toBe("done");
    expect(railState("map", "map")).toBe("current");
    expect(railState("validate", "map")).toBe("todo");
    expect(railState("validate", "done")).toBe("done");
  });

  it("finds a row outcome by its 1-based row number", () => {
    const result: BulkImportResult = { importType: "employee", rows: 2, accepted: 1, rejected: 1, dryRun: true, details: [
      { row: 1, key: "E1", outcome: "valid", reason: null },
      { row: 2, key: null, outcome: "rejected", reason: "Work email is required." },
    ] };
    expect(outcomeOf(result, 1)?.reason).toBe("Work email is required.");
    expect(outcomeOf(null, 0)).toBeUndefined();
  });

  it("formats sizes with a locale-aware unit", () => {
    expect(formatBytes(512, "en")).toBe("512 byte");
    expect(formatBytes(2048, "en")).toBe("2 kB");
  });
});
