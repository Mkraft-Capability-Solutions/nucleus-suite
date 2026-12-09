import { formatMinorString } from "@/lib/money/minor-string";
import type { Translate } from "../api";
import { SD_NS, type DueStatus, type Head } from "./types";

/** The currency exponent from the server (`currencies.minor_units`), else the ISO 4217 exponent ICU carries. */
export function exponentFor(currency: string, minorUnits: Record<string, number>): number {
  const stored = minorUnits[currency];
  if (typeof stored === "number" && Number.isInteger(stored)) return stored;
  return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 0;
}

export function money(minor: string | null, currency: string, minorUnits: Record<string, number>, locale: string, t: Translate): string {
  if (minor === null) return t("common.not_available", "Not available");
  return formatMinorString(minor, currency, exponentFor(currency, minorUnits), locale) ?? t("common.not_available", "Not available");
}

const HEAD_LABELS: Record<Head, [string, string]> = {
  tds: ["head_tds", "TDS (income tax)"],
  pf: ["head_pf", "Provident fund"],
  esi: ["head_esi", "Employee state insurance"],
  pt: ["head_pt", "Professional tax"],
  lwf: ["head_lwf", "Labour welfare fund"],
};

export function headLabel(t: Translate, head: Head): string {
  const [key, fallback] = HEAD_LABELS[head];
  return t(`${SD_NS}.${key}`, fallback);
}

const STATUS_LABELS: Record<DueStatus, [string, string]> = {
  pending: ["status_pending", "Pending"],
  filed: ["status_filed", "Filed"],
  late: ["status_late", "Late"],
};

export function statusLabel(t: Translate, status: DueStatus): string {
  const [key, fallback] = STATUS_LABELS[status];
  return t(`${SD_NS}.${key}`, fallback);
}

/** "2026-11" as a localized month and year. */
export function periodLabel(period: string, locale: string): string {
  const date = new Date(`${period}-01T00:00:00Z`);
  return Number.isNaN(date.getTime()) ? period : new Intl.DateTimeFormat(locale || undefined, { month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

export function dateLabel(iso: string | null, locale: string): string | null {
  if (!iso) return null;
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00Z` : iso);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}
