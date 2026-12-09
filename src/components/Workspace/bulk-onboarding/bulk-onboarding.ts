/**
 * Pure rules of the employee bulk onboarding wizard (BulkOnboardingModal). Response types mirror
 * `BulkImportResult` in src/server/organization/bulk-import.ts (client code cannot import server modules).
 */

export type RowOutcome = { row: number; key: string | null; outcome: "created" | "valid" | "rejected"; reason: string | null; id?: string };
export type BulkImportResult = { importType: string; rows: number; accepted: number; rejected: number; dryRun: boolean; details: RowOutcome[] };

export type WizardStep = "upload" | "map" | "validate" | "done";
export const WIZARD_STEPS: readonly WizardStep[] = ["upload", "map", "validate", "done"];

/** Rows accepted per request by POST /api/v1/bulk-import (MAX_IMPORT_ROWS on the server). */
export const MAX_IMPORT_ROWS = 500;
/** Upload ceiling for the CSV: 500 rows of the employee columns stay far below it. */
export const MAX_CSV_BYTES = 2 * 1024 * 1024;
const CSV_TYPES: ReadonlySet<string> = new Set(["text/csv", "application/csv", "application/vnd.ms-excel", "text/plain", ""]);

export type FileProblem = "type" | "size" | "empty" | null;

/** Why a picked file cannot be read as the onboarding CSV, or null when it can. */
export function checkCsvFile(file: { name: string; type: string; size: number }): FileProblem {
  if (!file.name.toLowerCase().endsWith(".csv") || !CSV_TYPES.has(file.type)) return "type";
  if (file.size === 0) return "empty";
  if (file.size > MAX_CSV_BYTES) return "size";
  return null;
}

/** State of a wizard step in the rail, given the current step. */
export function railState(step: WizardStep, current: WizardStep): "done" | "current" | "todo" {
  if (current === "done") return "done";
  const at = WIZARD_STEPS.indexOf(current);
  const index = WIZARD_STEPS.indexOf(step);
  return index < at ? "done" : index === at ? "current" : "todo";
}

/** Outcome of data row `index` (0-based) in a dry-run or import result. */
export function outcomeOf(result: BulkImportResult | null, index: number): RowOutcome | undefined {
  return result?.details.find((detail) => detail.row === index + 1);
}

/** Bytes in the viewer's locale with the largest fitting unit (B, kB, MB). */
export function formatBytes(bytes: number, locale: string | undefined): string {
  const unit = bytes >= 1024 * 1024 ? "megabyte" : bytes >= 1024 ? "kilobyte" : "byte";
  const value = unit === "megabyte" ? bytes / (1024 * 1024) : unit === "kilobyte" ? bytes / 1024 : bytes;
  return new Intl.NumberFormat(locale || undefined, { style: "unit", unit, unitDisplay: "short", maximumFractionDigits: 1 }).format(value);
}
