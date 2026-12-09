import type { FormFieldOption, FormFieldSpec, FormSchemaSpec } from "./types";
import { isFilledValue, type ProgressItem } from "./form-progress";

/** Values a schema form holds: text, numbers, booleans, picked option lists and files. */
export type DynamicValue = string | number | boolean | string[] | File | null;
export type DynamicValues = Record<string, DynamicValue>;
export type DynamicIssue = "required" | "email" | "date" | "number" | "min" | "max" | "pattern";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const NUMERIC: ReadonlySet<FormFieldSpec["type"]> = new Set(["number", "currency", "percentage"]);

function isDynamicValue(value: unknown): value is DynamicValue {
  return value === null || ["string", "number", "boolean"].includes(typeof value) || (Array.isArray(value) && value.every((entry) => typeof entry === "string"))
    || (typeof File !== "undefined" && value instanceof File);
}

export function initialDynamicValues(schema: FormSchemaSpec, initial: Record<string, unknown>): DynamicValues {
  const state: DynamicValues = {};
  for (const [key, value] of Object.entries(initial)) if (isDynamicValue(value)) state[key] = value;
  for (const section of schema.sections) {
    for (const field of section.fields) {
      if (state[field.key] !== undefined) continue;
      const fallback: DynamicValue = field.type === "switch" || field.type === "checkbox" ? false : field.type === "multi-select" ? [] : "";
      state[field.key] = isDynamicValue(field.defaultValue) ? field.defaultValue : fallback;
    }
  }
  return state;
}

export function optionsOf(field: FormFieldSpec, picklist: (code: string) => FormFieldOption[]): FormFieldOption[] {
  const raw = field.picklistCode ? picklist(field.picklistCode) : (field.options ?? []).map((option) => (typeof option === "string" ? { value: option, label: option } : option));
  return Array.from(new Map(raw.map((option) => [option.value, option])).values());
}

/** Client checks mirroring the schema; the caller's server stays authoritative. */
export function validateDynamic(schema: FormSchemaSpec, values: DynamicValues): Record<string, DynamicIssue> {
  const issues: Record<string, DynamicIssue> = {};
  for (const field of schema.sections.flatMap((section) => section.fields)) {
    const value = values[field.key];
    if (field.disabled) continue;
    if (!isFilledValue(value)) {
      if (field.required) issues[field.key] = "required";
      continue;
    }
    if (field.type === "email" && typeof value === "string" && !EMAIL.test(value.trim())) issues[field.key] = "email";
    else if (field.type === "date" && typeof value === "string" && !ISO_DATE.test(value)) issues[field.key] = "date";
    else if (NUMERIC.has(field.type)) {
      const number = typeof value === "number" ? value : Number(value);
      if (!Number.isFinite(number)) issues[field.key] = "number";
      else if (field.min !== undefined && number < field.min) issues[field.key] = "min";
      else if (field.max !== undefined && number > field.max) issues[field.key] = "max";
    } else if (field.pattern && typeof value === "string" && !new RegExp(field.pattern).test(value)) issues[field.key] = "pattern";
  }
  return issues;
}

/** Numeric fields are submitted as numbers (as the previous engine's schema required). */
export function submitValues(schema: FormSchemaSpec, values: DynamicValues): DynamicValues {
  const out: DynamicValues = { ...values };
  for (const field of schema.sections.flatMap((section) => section.fields)) {
    const value = out[field.key];
    if (NUMERIC.has(field.type) && typeof value === "string" && value.trim() !== "") out[field.key] = Number(value);
  }
  return out;
}

export function dynamicProgress(schema: FormSchemaSpec, values: DynamicValues, errors: Record<string, string>, picklist: (code: string) => FormFieldOption[], yesLabel: string): ProgressItem[] {
  return schema.sections.flatMap((section) => section.fields).map((field) => {
    const value = values[field.key];
    const options = optionsOf(field, picklist);
    const label = (entry: string) => options.find((option) => String(option.value) === entry)?.label ?? entry;
    const display = !isFilledValue(value) ? "" : typeof File !== "undefined" && value instanceof File ? value.name : typeof value === "boolean" ? yesLabel
      : Array.isArray(value) ? value.map(label).join(", ") : field.type === "password" ? "••••••" : label(String(value));
    return { key: field.key, label: field.label, required: Boolean(field.required), filled: isFilledValue(value), display, error: errors[field.key], skipped: field.disabled };
  });
}
