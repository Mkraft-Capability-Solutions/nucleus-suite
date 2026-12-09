import Decimal from "decimal.js";

/**
 * Money arithmetic for travel requests and expense claims. Amounts travel as integer minor units with
 * an ISO 4217 currency; every sum, comparison and conversion goes through Decimal.js so no binary
 * floating-point value ever touches a figure. The minor-unit exponent comes from Intl (JPY 0,
 * INR 2, KWD 3), never from an assumed two decimals.
 */

const Money = Decimal.clone({ precision: 40, rounding: Decimal.ROUND_HALF_EVEN });

/** Number of minor-unit digits for an ISO 4217 currency, from Intl; null when the code is unknown. */
export function currencyExponent(currency: string): number | null {
  if (!/^[A-Z]{3}$/.test(currency)) return null;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? null;
  } catch {
    return null;
  }
}

/** True when the value is a whole, non-negative, safely representable minor-unit amount. */
export function isMinorAmount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

/**
 * A user-entered major-unit amount ("1250.50") as integer minor units. Null when the text is not a
 * plain non-negative decimal, carries more fraction digits than the currency allows, or overflows.
 */
export function majorToMinor(input: string, currency: string): number | null {
  const exponent = currencyExponent(currency);
  const text = input.trim();
  if (exponent === null || !/^\d+(\.\d+)?$/.test(text)) return null;
  const value = new Money(text);
  if (value.decimalPlaces() > exponent) return null;
  const minor = value.times(new Money(10).pow(exponent));
  if (!minor.isInteger() || minor.greaterThan(Number.MAX_SAFE_INTEGER)) return null;
  return minor.toNumber();
}

/** Minor units as a plain decimal string in major units ("125050" INR → "1250.50"), for files and exports. */
export function minorToMajor(minor: number, currency: string): string {
  const exponent = currencyExponent(currency) ?? 2;
  return new Money(minor).dividedBy(new Money(10).pow(exponent)).toFixed(exponent);
}

/** Exact sum of minor-unit amounts. Throws when the result leaves the safe-integer range. */
export function sumMinor(values: readonly number[]): number {
  const total = values.reduce((sum, value) => sum.plus(value), new Money(0));
  if (total.abs().greaterThan(Number.MAX_SAFE_INTEGER)) throw new RangeError("Amount exceeds the representable range.");
  return total.toNumber();
}

/** `a - b` in minor units, exact. */
export function subtractMinor(a: number, b: number): number {
  return new Money(a).minus(b).toNumber();
}

/** The share `percent` of `minor`, rounded down to a whole minor unit (a cap must never round up). */
export function percentOfMinor(minor: number, percent: number): number {
  return new Money(minor).times(percent).dividedBy(100).toDecimalPlaces(0, Decimal.ROUND_DOWN).toNumber();
}

/** Signed comparison: -1, 0 or 1. */
export function compareMinor(a: number, b: number): -1 | 0 | 1 {
  return new Money(a).comparedTo(b) as -1 | 0 | 1;
}
