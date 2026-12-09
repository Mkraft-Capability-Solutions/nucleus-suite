import { isFilledValue, type ProgressItem } from "@/core/form-engine/form-progress";
import type { LookupKind, LookupState, ResolvedField, Translate } from "./data";
import { NS } from "./data";

/** Human-readable value of one record field for the live summary: lookup and choice labels, never raw ids. */
export function displayValue(field: ResolvedField, value: unknown, lookups: Partial<Record<LookupKind, LookupState>>, t: Translate): string {
  if (!isFilledValue(value)) return "";
  if (typeof value === "boolean") return value ? t(`${NS}.text_yes`, "Yes") : t(`${NS}.text_no`, "No");
  if (typeof File !== "undefined" && value instanceof File) return value.name;
  const text = Array.isArray(value) ? value.map(String) : [String(value)];
  const state = field.lookup ? lookups[field.lookup] : undefined;
  const options = state && state.status === "ready" ? state.options : field.choices;
  return text.map((entry) => options.find((option) => option.value === entry)?.label ?? entry).join(", ");
}

export function progressItems(fields: ReadonlyArray<ResolvedField>, values: Record<string, unknown>, errors: Record<string, string>, lookups: Partial<Record<LookupKind, LookupState>>, t: Translate): ProgressItem[] {
  return fields.map((field) => ({
    key: field.key,
    label: field.label,
    required: Boolean(field.required),
    filled: isFilledValue(values[field.key]),
    display: displayValue(field, values[field.key], lookups, t),
    error: errors[field.key],
  }));
}
