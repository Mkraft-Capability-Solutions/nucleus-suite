/**
 * Pure helpers behind the live summary of a generic record form (ActionFormModal, DynamicFormEngine and the
 * operational record forms): how many required fields are filled, which are still missing or invalid, and how a
 * flat field list falls into numbered sections. No React, no I/O — unit tested in form-progress.test.ts.
 */

/** One field as the summary sees it. `display` is the already formatted, human-readable value (never an id). */
export type ProgressItem = {
  key: string;
  label: string;
  required: boolean;
  filled: boolean;
  display?: string;
  error?: string;
  /** Read-only / unavailable fields do not count towards completion. */
  skipped?: boolean;
};

export type ProgressSummary = {
  required: number;
  requiredFilled: number;
  filled: number;
  /** Required fields that are still empty, in form order. */
  missing: ProgressItem[];
  /** Fields with a validation error, in form order. */
  invalid: ProgressItem[];
  /** 0–1 completion of the required fields (1 when nothing is required and something is filled). */
  ratio: number;
  complete: boolean;
};

/** Longest value echoed in the summary; longer text is cut at a word boundary with an ellipsis. */
export const SUMMARY_VALUE_MAX = 120;

export function isFilledValue(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean") return value;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

export function clipValue(text: string, max = SUMMARY_VALUE_MAX): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

export function summarizeProgress(items: ReadonlyArray<ProgressItem>): ProgressSummary {
  const counted = items.filter((item) => !item.skipped);
  const required = counted.filter((item) => item.required);
  const requiredFilled = required.filter((item) => item.filled).length;
  const filled = counted.filter((item) => item.filled).length;
  const missing = required.filter((item) => !item.filled);
  const invalid = counted.filter((item) => Boolean(item.error));
  const ratio = required.length > 0 ? requiredFilled / required.length : filled > 0 ? 1 : 0;
  return { required: required.length, requiredFilled, filled, missing, invalid, ratio, complete: missing.length === 0 && invalid.length === 0 };
}

/** True when every required field of a section is filled, nothing in it is invalid and something was entered. */
export function sectionDone(items: ReadonlyArray<ProgressItem>): boolean {
  const counted = items.filter((item) => !item.skipped);
  if (counted.length === 0) return false;
  const summary = summarizeProgress(counted);
  return summary.complete && summary.filled > 0;
}

export type KindGroupId = "details" | "schedule" | "attachments" | "notes";

const GROUP_OF: Record<string, KindGroupId> = {
  date: "schedule",
  datetime: "schedule",
  month: "schedule",
  time: "schedule",
  file: "attachments",
  textarea: "notes",
};

const GROUP_ORDER: ReadonlyArray<KindGroupId> = ["details", "schedule", "attachments", "notes"];

/**
 * Splits a flat field list into the sections a person fills in order: what it is, when, attachments, notes.
 * Field order inside a group is kept; empty groups are left out. A form whose fields all share one group, or that
 * would get a one-field "details" group, stays a single "details" section.
 */
export function groupFieldsByKind<T extends { kind: string }>(fields: ReadonlyArray<T>): Array<{ id: KindGroupId; fields: T[] }> {
  const buckets = new Map<KindGroupId, T[]>();
  for (const field of fields) {
    const id = GROUP_OF[field.kind] ?? "details";
    buckets.set(id, [...(buckets.get(id) ?? []), field]);
  }
  const groups = GROUP_ORDER.filter((id) => buckets.has(id)).map((id) => ({ id, fields: buckets.get(id) ?? [] }));
  if (groups.length <= 1) return [{ id: "details", fields: [...fields] }];
  return groups;
}
