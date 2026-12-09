import { decimalToMinor } from "@/lib/money/minor-string";

/**
 * Pure helpers behind the compliance popups' live summaries. Client figures are a preview only: the server re-checks
 * every amount and date. Money stays in integer minor units (BigInt for decimal strings) — no floating point.
 */

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

export function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

/** Minor-unit digits of an ISO 4217 currency from Intl (JPY 0, INR 2, KWD 3); null for an unknown code. */
export function currencyExponent(currency: string): number | null {
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? null;
  } catch {
    return null;
  }
}

/** A typed major-unit amount ("1250.50") as safe integer minor units for `currency`; null when invalid. */
export function majorInputToMinor(input: string, currency: string): number | null {
  const exponent = currencyExponent(currency);
  if (exponent === null) return null;
  const minor = decimalToMinor(input, exponent);
  if (minor === null) return null;
  const value = BigInt(minor);
  return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : null;
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); positive when `to` is later. Null for an invalid date. */
export function daysBetween(from: string, to: string): number | null {
  if (!isIsoDate(from) || !isIsoDate(to)) return null;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

/** `a - b` for integer minor units carried as decimal strings; null when either is not an integer string. */
export function subtractMinorStrings(a: string, b: string): string | null {
  if (!/^-?\d+$/.test(a) || !/^-?\d+$/.test(b)) return null;
  return (BigInt(a) - BigInt(b)).toString();
}

/** Absolute value of an integer minor-unit string. */
export function absMinorString(value: string): string {
  return value.startsWith("-") ? value.slice(1) : value;
}

/** How many of `keys` are still blank in `form`. */
export function countBlank<K extends string>(form: Readonly<Record<K, string>>, keys: ReadonlyArray<K>): number {
  return keys.filter((key) => !form[key].trim()).length;
}
