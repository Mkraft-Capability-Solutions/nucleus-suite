import type { ReportCell, ReportColumn, ReportFilters, ReportLabelSet, ReportRow } from "./types";

/**
 * Cell formatting for the report results table. Pure and locale-aware (Intl); a value the record does not hold is
 * reported as missing by the caller (null), never as 0 or a dash. `minutes` renders as hours and minutes.
 */

/** Statuses the locale files name (reports.statuses.*); `notice` is an alias of `on_notice`. */
export const STATUS_ALIASES: Readonly<Record<string, string>> = { notice: "on_notice" };
export const KNOWN_STATUSES: ReadonlySet<string> = new Set([
  "active", "on_leave", "on_notice", "resigned", "separated", "generated", "published", "viewed", "archived", "pending", "filed", "late",
  "present", "half_day", "absent", "leave", "holiday", "rest_day", "approved", "rejected", "pending_approval", "draft", "inactive",
]);

export function statusKey(value: string): string | null {
  const key = value.trim().toLowerCase().replace(/[\s-]+/g, "_");
  const resolved = STATUS_ALIASES[key] ?? key;
  return KNOWN_STATUSES.has(resolved) ? resolved : null;
}

/** Readable form of a status the locale files do not name ("on_probation" becomes "On probation"). */
export function humanizeStatus(value: string): string {
  const text = value.trim().replace(/[_-]+/g, " ").toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Readable form of a dotted or upper-case code the locale files do not name ("leave.request_approved" → "Leave › Request approved"). */
export function humanizeCode(value: string): string {
  return value.split(".").map((part) => humanizeStatus(part)).filter((part) => part !== "").join(" › ");
}

/** Every word capitalised ("TAMIL NADU" → "Tamil Nadu"), for proper names stored in upper case. */
export function titleCase(value: string): string {
  return value.trim().toLowerCase().replace(/[_-]+/g, " ").replace(/(^|\s)(\p{L})/gu, (_match, space: string, letter: string) => `${space}${letter.toUpperCase()}`);
}

/** Fallback text of a label-set value the locale files do not name. */
export function labelFallback(set: ReportLabelSet, value: string): string {
  if (set === "audit_action") return humanizeCode(value);
  if (set === "state") return titleCase(value);
  return humanizeStatus(value);
}

/** Locale key of a label-set value (`reports.values.<set>.<value>`), normalised the same way for every caller. */
export function labelValueKey(set: ReportLabelSet, value: string): string {
  return `reports.values.${set}.${value.trim().toLowerCase().replace(/[\s.-]+/g, "_")}`;
}

function parseDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}

export function formatMinutes(locale: string, minutes: number): string {
  const hours = Math.trunc(minutes / 60);
  const rest = Math.trunc(minutes % 60);
  const unit = (value: number, kind: "hour" | "minute") => new Intl.NumberFormat(locale || undefined, { style: "unit", unit: kind, unitDisplay: "short" }).format(value);
  if (hours === 0) return unit(rest, "minute");
  return rest === 0 ? unit(hours, "hour") : new Intl.ListFormat(locale || undefined, { style: "narrow", type: "unit" }).format([unit(hours, "hour"), unit(rest, "minute")]);
}

export type CellText =
  | { kind: "text"; text: string }
  | { kind: "status"; value: string }
  | { kind: "label"; set: ReportLabelSet; value: string }
  | { kind: "boolean"; value: boolean }
  | { kind: "missing" };

/** "2026-07" as the locale's month and year ("Jul 2026"); null when the value is not a YYYY-MM period. */
export function formatPeriod(locale: string, value: string): string | null {
  const match = /^(\d{4})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const month = Number(match[2]);
  if (month < 1 || month > 12) return null;
  return new Intl.DateTimeFormat(locale || undefined, { month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(Number(match[1]), month - 1, 1)));
}

/** The displayable form of one cell: text, a status to localise, a yes/no, or "missing". */
export function formatCell(column: ReportColumn, row: ReportRow, locale: string): CellText {
  const value: ReportCell | undefined = row[column.key];
  if (value === null || value === undefined || value === "") return { kind: "missing" };
  if (typeof value === "boolean") return { kind: "boolean", value };
  const lang = locale || undefined;
  switch (column.type) {
    case "number": {
      const number = typeof value === "number" ? value : Number(value);
      return Number.isFinite(number) ? { kind: "text", text: new Intl.NumberFormat(lang).format(number) } : { kind: "text", text: String(value) };
    }
    case "minutes": {
      const minutes = typeof value === "number" ? value : Number(value);
      return Number.isFinite(minutes) ? { kind: "text", text: formatMinutes(locale, minutes) } : { kind: "text", text: String(value) };
    }
    case "money": {
      const amount = Number(value);
      const currency = typeof row.currency === "string" && /^[A-Za-z]{3}$/.test(row.currency) ? row.currency.toUpperCase() : null;
      if (!Number.isFinite(amount)) return { kind: "text", text: String(value) };
      return { kind: "text", text: new Intl.NumberFormat(lang, currency ? { style: "currency", currency } : { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount) };
    }
    case "date": {
      const day = typeof value === "string" ? parseDay(value) : null;
      return { kind: "text", text: day ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeZone: "UTC" }).format(day) : String(value) };
    }
    case "datetime": {
      const instant = typeof value === "string" ? new Date(value.replace(" ", "T")) : null;
      return { kind: "text", text: instant && !Number.isNaN(instant.getTime()) ? new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(instant) : String(value) };
    }
    case "period": return { kind: "text", text: formatPeriod(locale, String(value)) ?? String(value) };
    case "status": return { kind: "status", value: String(value) };
    case "label": return column.labelSet ? { kind: "label", set: column.labelSet, value: String(value) } : { kind: "text", text: String(value) };
    case "text": return { kind: "text", text: String(value) };
    default: {
      const unreachable: never = column.type;
      return { kind: "text", text: String(unreachable) };
    }
  }
}

/** Translator shape shared by the client hook and the server's `translate` (key + fallback text). */
export type ReportTranslate = (key: string, fallback?: string) => string;

/** The final display text of a cell: the same rules the table applies, for exports (XLSX / PDF) and tests. */
export function cellDisplay(column: ReportColumn, row: ReportRow, locale: string, t: ReportTranslate, missing: string): string {
  const cell = formatCell(column, row, locale);
  switch (cell.kind) {
    case "missing": return missing;
    case "boolean": return t(cell.value ? "reports.run.yes" : "reports.run.no");
    case "status": return statusLabel(cell.value, t);
    case "label": return t(labelValueKey(cell.set, cell.value), labelFallback(cell.set, cell.value));
    case "text": return cell.text;
    default: {
      const unreachable: never = cell;
      return String(unreachable);
    }
  }
}

/** Localised status text: the locale's name when there is one, else a readable form of the value. */
export function statusLabel(value: string, t: ReportTranslate): string {
  const key = statusKey(value);
  return t(`reports.statuses.${key ?? value.trim().toLowerCase().replace(/[\s-]+/g, "_")}`, humanizeStatus(value));
}

/** Drops empty filter values so a request and a saved view carry only what the member set. */
export function cleanFilters(filters: Readonly<Record<string, string | undefined>>): ReportFilters {
  return Object.fromEntries(Object.entries(filters).filter(([, value]) => typeof value === "string" && value.trim() !== "").map(([key, value]) => [key, (value as string).trim()])) as ReportFilters;
}

/** The pages of a result: at least one, never fewer than the current. */
export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, pageSize)));
}
