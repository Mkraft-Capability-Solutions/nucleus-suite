/**
 * Editable list fields of the master-data form are one row per line, columns separated by "|".
 * Pure helpers so the round trip is unit-tested.
 */
export type ListKey = "entities" | "locations" | "departments" | "grades" | "leaveTypes" | "payComponents";

/** Column order per list (keys of the profile row objects). */
export const LIST_COLUMNS: Readonly<Record<ListKey, readonly string[]>> = {
  entities: ["code", "name", "kind"],
  locations: ["code", "name", "city", "state"],
  departments: ["code", "name"],
  grades: ["code", "name", "level"],
  leaveTypes: ["code", "name", "annualDays", "carryForward", "paid"],
  payComponents: ["code", "name", "kind"],
};

const NUMERIC = new Set(["level", "annualDays", "carryForward"]);
const BOOLEAN = new Set(["paid"]);

export function formatLines(rows: ReadonlyArray<Record<string, unknown>>, key: ListKey): string {
  return rows.map((row) => LIST_COLUMNS[key].map((column) => String(row[column] ?? "")).join(" | ")).join("\n");
}

export function parseLines(text: string, key: ListKey): Array<Record<string, unknown>> {
  return text.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
    const cells = line.split("|").map((cell) => cell.trim());
    return Object.fromEntries(LIST_COLUMNS[key].map((column, index) => {
      const cell = cells[index] ?? "";
      if (NUMERIC.has(column)) return [column, Number(cell)];
      if (BOOLEAN.has(column)) return [column, /^(true|yes|y|1)$/i.test(cell)];
      return [column, cell];
    }));
  });
}
