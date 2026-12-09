import type { CurrencyTotal, DemoDataReport, PerTableRow } from "./types";

/** Number of minor units per major unit for a currency, from Intl (JPY → 0, INR → 2, KWD → 3). */
export function minorDigits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export function formatMinor(amountMinor: number, currency: string, locale: string): string {
  const digits = minorDigits(currency);
  const major = amountMinor / 10 ** digits;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(major);
  } catch {
    return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(major);
  }
}

export function formatCount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(value);
}

export function formatDateTime(iso: string, locale: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export type TableTotals = { created: number; deleted: number; skipped: number };

export function tableTotals(rows: readonly PerTableRow[]): TableTotals {
  return rows.reduce((sum, row) => ({ created: sum.created + row.created, deleted: sum.deleted + row.deleted, skipped: sum.skipped + row.skipped }), { created: 0, deleted: 0, skipped: 0 });
}

/** Headcount and group-currency payroll summed across currencies (own-currency amounts are not additive). */
export function currencyTotals(rows: readonly CurrencyTotal[]): { headcount: number; groupCurrencyMinor: number } {
  return rows.reduce((sum, row) => ({ headcount: sum.headcount + row.headcount, groupCurrencyMinor: sum.groupCurrencyMinor + row.groupCurrencyMinor }), { headcount: 0, groupCurrencyMinor: 0 });
}

/** Rows sorted by headcount (desc) then currency code, for a stable table. */
export function sortCurrencies(rows: readonly CurrencyTotal[]): CurrencyTotal[] {
  return [...rows].sort((a, b) => b.headcount - a.headcount || a.currency.localeCompare(b.currency));
}

/** Rows that will be (or were) deleted, largest first — what a cleanup dry run shows. */
export function deletionRows(rows: readonly PerTableRow[]): PerTableRow[] {
  return rows.filter((row) => row.deleted > 0).sort((a, b) => b.deleted - a.deleted || a.table.localeCompare(b.table));
}

export function reportFileName(report: Pick<DemoDataReport, "batchId" | "mode" | "dryRun">): string {
  const safe = (value: string) => value.replace(/[^A-Za-z0-9_-]+/g, "-");
  return `demo-data-${safe(report.mode)}${report.dryRun ? "-dry-run" : ""}-${safe(report.batchId || "report")}.json`;
}

export function reportJson(report: DemoDataReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

/** Narrows an unknown payload to a report (bare or wrapped in `{ data }`). */
export function asReport(payload: unknown): DemoDataReport | null {
  const candidate = payload && typeof payload === "object" && "data" in payload ? (payload as { data: unknown }).data : payload;
  if (!candidate || typeof candidate !== "object") return null;
  const value = candidate as Partial<DemoDataReport>;
  if (typeof value.batchId !== "string" || !Array.isArray(value.perTable)) return null;
  return {
    batchId: value.batchId,
    mode: value.mode ?? "seed",
    dryRun: Boolean(value.dryRun),
    startedAt: value.startedAt ?? "",
    finishedAt: value.finishedAt ?? "",
    actor: value.actor ?? "",
    tenant: value.tenant ?? "",
    ...(value.scope ? { scope: value.scope } : {}),
    ...(value.groupCurrency ? { groupCurrency: value.groupCurrency } : {}),
    perTable: value.perTable,
    sample: Array.isArray(value.sample) ? value.sample : [],
    byCurrency: Array.isArray(value.byCurrency) ? value.byCurrency : [],
    warnings: Array.isArray(value.warnings) ? value.warnings : [],
    errors: Array.isArray(value.errors) ? value.errors : [],
  };
}
