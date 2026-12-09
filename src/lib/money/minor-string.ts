/**
 * Exact money helpers for amounts carried as integer minor units in a decimal STRING (bigint-safe JSON).
 * The exponent comes from the server (`currencies.minor_units`), never assumed. No floating point is used:
 * formatting passes a decimal string literal to `Intl.NumberFormat`, which formats it without rounding through a float.
 */

const MINOR = /^-?\d+$/;
const MAJOR_INPUT = /^\d+(?:[.,]\d+)?$/;

/** "-12345", 2 -> "-123.45"; "7", 3 -> "0.007". Returns null for a value that is not an integer string. */
export function minorToDecimalString(minor: string, exponent: number): string | null {
  if (!MINOR.test(minor) || !Number.isInteger(exponent) || exponent < 0) return null;
  const negative = minor.startsWith("-");
  const digits = (negative ? minor.slice(1) : minor).replace(/^0+(?=\d)/, "");
  if (exponent === 0) return `${negative ? "-" : ""}${digits}`;
  const padded = digits.padStart(exponent + 1, "0");
  const whole = padded.slice(0, padded.length - exponent);
  const fraction = padded.slice(padded.length - exponent);
  return `${negative && /[1-9]/.test(padded) ? "-" : ""}${whole}.${fraction}`;
}

/**
 * Parses what a person typed in major units ("1234.5" or "1234,5", no grouping) into minor units. Returns null when
 * the text is not a plain amount or carries more decimals than the currency allows.
 */
export function decimalToMinor(input: string, exponent: number): string | null {
  const value = input.trim();
  if (!MAJOR_INPUT.test(value) || !Number.isInteger(exponent) || exponent < 0) return null;
  const [whole, fraction = ""] = value.split(/[.,]/) as [string, string?];
  if (fraction.length > exponent) return null;
  const combined = `${whole}${fraction.padEnd(exponent, "0")}`.replace(/^0+(?=\d)/, "");
  return combined;
}

/** Locale-formatted currency text for a minor-unit string, or null when the value cannot be formatted. */
export function formatMinorString(minor: string, currency: string, exponent: number, locale: string): string | null {
  const decimal = minorToDecimalString(minor, exponent);
  if (decimal === null) return null;
  try {
    return new Intl.NumberFormat(locale || undefined, { style: "currency", currency, minimumFractionDigits: exponent, maximumFractionDigits: exponent }).format(decimal as Intl.StringNumericLiteral);
  } catch {
    return null;
  }
}
