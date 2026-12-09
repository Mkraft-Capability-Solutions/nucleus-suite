import { compareMinor, currencyExponent, majorToMinor, minorToMajor, subtractMinor } from "@/lib/travel-expense/money";

/**
 * Money maths for the variance decision preview (VarianceDialog). Amounts are integer minor units in the invoice's
 * ISO 4217 currency; conversions go through the Decimal.js helpers, and the minor-unit exponent comes from Intl
 * (never an assumed two decimals). The server re-checks the approved amount against the invoice.
 */

export type VarianceAction = "accept" | "query" | "reduce";
export type AmountProblem = "invalid" | "over";
export type AmountCheck = { minor: number | null; problem: AmountProblem | null };

/** The amount field's starting value: the gate-verified amount, when the vendor billed any hours. */
export function defaultApprovedText(billedHours: number, verifiedMinor: number, currency: string): string {
  if (billedHours <= 0 || currencyExponent(currency) === null) return "";
  return minorToMajor(Math.max(0, Math.round(verifiedMinor)), currency);
}

/** Parse the amount to pay; it may not exceed a positive invoice amount (the server's own rule). */
export function checkApprovedAmount(text: string, currency: string, billedMinor: number): AmountCheck {
  const minor = majorToMinor(text, currency);
  if (minor === null) return { minor: null, problem: "invalid" };
  if (billedMinor > 0 && compareMinor(minor, billedMinor) > 0) return { minor, problem: "over" };
  return { minor, problem: null };
}

/** How much less than invoiced the decision pays (0 when it pays the invoice in full). */
export function shortfallMinor(billedMinor: number, approvedMinor: number): number {
  const gap = subtractMinor(billedMinor, approvedMinor);
  return gap > 0 ? gap : 0;
}

/** Minor units formatted with Intl at the currency's own precision; a plain number when the code is unknown. */
export function formatMinorExact(locale: string | undefined, minor: number, currency: string): string {
  const exponent = currencyExponent(currency);
  if (exponent === null) return new Intl.NumberFormat(locale || undefined).format(minor);
  const major = Number(minorToMajor(minor, currency));
  return new Intl.NumberFormat(locale || undefined, { style: "currency", currency, minimumFractionDigits: exponent, maximumFractionDigits: exponent }).format(major);
}
