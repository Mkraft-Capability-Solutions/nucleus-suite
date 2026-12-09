/**
 * Bulk import field definitions, one list per import type accepted by POST /api/v1/bulk-import.
 * `key` is the canonical record key the server reads first (src/server/organization/bulk-import.ts);
 * `required` mirrors the server row schema. Labels are locale keys
 * (`components.Workspace.ImportFields.field_<key>`), never text here.
 */
export type ImportType = "employee" | "attendance" | "leave" | "candidates";
export type ImportField = { readonly key: string; readonly required: boolean };

export const IMPORT_TYPES: readonly ImportType[] = ["employee", "attendance", "leave", "candidates"];

export const IMPORT_FIELDS: Readonly<Record<ImportType, readonly ImportField[]>> = {
  employee: [
    { key: "employeeCode", required: true },
    { key: "firstName", required: true },
    { key: "lastName", required: true },
    { key: "workEmail", required: true },
    { key: "designation", required: true },
    { key: "department", required: true },
    { key: "location", required: true },
    { key: "joiningDate", required: false },
  ],
  attendance: [
    { key: "employeeCode", required: true },
    { key: "workDate", required: true },
    { key: "punchIn", required: true },
    { key: "punchOut", required: true },
  ],
  leave: [
    { key: "employeeCode", required: true },
    { key: "leaveType", required: true },
    { key: "days", required: true },
    { key: "note", required: false },
  ],
  candidates: [
    { key: "name", required: true },
    { key: "email", required: false },
    { key: "phone", required: false },
    { key: "source", required: false },
  ],
};

/** Marker for a target field left unmapped. */
export const UNMAPPED = "";

const normalise = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Map each target field to the file header with the same normalised name (exact match only, no guessing). */
export function autoMapColumns(fields: readonly ImportField[], headers: readonly string[]): Record<string, string> {
  const byName = new Map(headers.map((header) => [normalise(header), header]));
  return Object.fromEntries(fields.map((field) => [field.key, byName.get(normalise(field.key)) ?? UNMAPPED]));
}

/** Records keyed by target field from the mapped file columns; unmapped or empty cells are left out. */
export function mapRecords(rows: ReadonlyArray<Record<string, string>>, mapping: Record<string, string>): Array<Record<string, string>> {
  return rows.map((row) => {
    const record: Record<string, string> = {};
    for (const [field, header] of Object.entries(mapping)) {
      const value = header ? row[header]?.trim() : undefined;
      if (value) record[field] = value;
    }
    return record;
  });
}

/** Required fields with no column mapped. */
export function missingRequired(fields: readonly ImportField[], mapping: Record<string, string>): string[] {
  return fields.filter((field) => field.required && !mapping[field.key]).map((field) => field.key);
}
