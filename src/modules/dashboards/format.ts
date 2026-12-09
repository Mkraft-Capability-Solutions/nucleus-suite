import { missingText } from "@/lib/display/missing";
/** Number formatting for dashboard values (stat tiles, axes, tooltips, tables). */

export type ValueFormat = "count" | "percent" | "hours" | "days" | "money" | "decimal" | "years" | "text" | "date";

/** Locale used when a caller has none (tests, server code). */
export const DEFAULT_FORMAT_LOCALE = "en-IN";

export function formatDate(value: string, locale: string = DEFAULT_FORMAT_LOCALE): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))));
}

function unit(value: number, locale: string, name: "hour" | "day" | "year", display: "short" | "long" | "narrow"): string {
  return new Intl.NumberFormat(locale, { style: "unit", unit: name, unitDisplay: display, maximumFractionDigits: 1 }).format(value);
}

/** Full value: tables, tooltips. */
export function formatValue(value: number | string | null | undefined, format: ValueFormat = "count", currency = "INR", locale: string = DEFAULT_FORMAT_LOCALE): string {
  if (value === null || value === undefined || value === "") return missingText(locale);
  if (typeof value === "string") return format === "date" ? formatDate(value, locale) : value;
  if (!Number.isFinite(value)) return missingText(locale);
  switch (format) {
    case "percent": return `${value.toLocaleString(locale, { maximumFractionDigits: 1 })}%`;
    case "hours": return unit(value, locale, "hour", "narrow");
    case "days": return unit(value, locale, "day", "long");
    case "years": return unit(value, locale, "year", "short");
    case "money": return new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }).format(value);
    case "decimal": return value.toLocaleString(locale, { maximumFractionDigits: 2 });
    default: return value.toLocaleString(locale, { maximumFractionDigits: 0 });
  }
}

/** Compact value for stat tiles and axes: 1,284 · 12.9K · ₹4.2M. Small values stay in full. */
export function formatCompact(value: number | string | null | undefined, format: ValueFormat = "count", currency = "INR", locale: string = DEFAULT_FORMAT_LOCALE): string {
  if (typeof value !== "number" || Math.abs(value) < 10_000) return formatValue(value, format, currency, locale);
  if (format === "money") return new Intl.NumberFormat(locale, { style: "currency", currency, notation: "compact", maximumFractionDigits: 1 }).format(value);
  if (format === "count" || format === "decimal") return new Intl.NumberFormat(locale, { notation: "compact", maximumFractionDigits: 1 }).format(value);
  return formatValue(value, format, currency, locale);
}
