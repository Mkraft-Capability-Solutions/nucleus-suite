/**
 * Amount in words for payslips and payment advices ("Indian Rupees Three Lakh Thirty-Eight Thousand Only").
 *
 * English only: spelling numbers out is grammar, not a translatable label, and the other ten locales need their own
 * number grammars. For any non-English locale this returns `null` and the caller omits the line (never an English
 * sentence on a translated document). INR uses the Indian system (thousand, lakh, crore); other currencies use the
 * international system (thousand, million, billion). The currency name comes from `Intl.NumberFormat` (`currencyDisplay: "name"`).
 */

const ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve",
  "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"] as const;
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"] as const;
const INDIAN_SCALES: ReadonlyArray<readonly [number, string]> = [[10_000_000, "Crore"], [100_000, "Lakh"], [1_000, "Thousand"]];
const INTERNATIONAL_SCALES: ReadonlyArray<readonly [number, string]> = [[1_000_000_000, "Billion"], [1_000_000, "Million"], [1_000, "Thousand"]];
const HUNDRED = "Hundred";
const ZERO = "Zero";
const AND = "and";
const ONLY = "Only";

function belowThousand(value: number): string {
  const parts: string[] = [];
  const hundreds = Math.floor(value / 100);
  const rest = value % 100;
  if (hundreds > 0) parts.push(`${ONES[hundreds]} ${HUNDRED}`);
  if (rest > 0) {
    if (rest < 20) parts.push(ONES[rest]);
    else parts.push(rest % 10 === 0 ? TENS[Math.floor(rest / 10)] : `${TENS[Math.floor(rest / 10)]}-${ONES[rest % 10]}`);
  }
  return parts.join(" ");
}

/** Whole number in English words with the given scale ladder (largest first). */
export function integerInWords(value: number, indian: boolean): string {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError("integerInWords expects a non-negative safe integer");
  if (value === 0) return ZERO;
  const scales = indian ? INDIAN_SCALES : INTERNATIONAL_SCALES;
  const parts: string[] = [];
  let rest = value;
  for (const [size, name] of scales) {
    const count = Math.floor(rest / size);
    if (count > 0) {
      // Indian crores can exceed 99, e.g. "One Hundred Twenty Crore"; recurse for the multiplier.
      parts.push(`${count >= 1000 ? integerInWords(count, indian) : belowThousand(count)} ${name}`);
      rest %= size;
    }
  }
  if (rest > 0) parts.push(belowThousand(rest));
  return parts.join(" ");
}

function minorUnits(currency: string): number {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/** Currency name in the grammatical number that matches `whole` (e.g. "Indian Rupees"), title-cased. */
function currencyName(currency: string, locale: string, whole: number): string {
  try {
    const part = new Intl.NumberFormat(locale, { style: "currency", currency, currencyDisplay: "name" })
      .formatToParts(whole)
      .find((item) => item.type === "currency")?.value;
    if (part) return part.replace(/\b\w/g, (char) => char.toUpperCase());
  } catch {
    // Unknown currency code: fall through to the ISO code itself.
  }
  return currency;
}

/** `minor` units of `currency` in English words, or `null` when the locale is not English. */
export function amountInWords(minor: number, currency: string, locale: string): string | null {
  if (!/^en\b/i.test(locale)) return null;
  const digits = minorUnits(currency);
  const factor = 10 ** digits;
  const absolute = Math.abs(Math.round(minor));
  const whole = Math.floor(absolute / factor);
  const fraction = absolute % factor;
  const indian = currency === "INR";
  const name = currencyName(currency, indian ? "en-IN" : locale, whole);
  const fractionText = fraction > 0 ? ` ${AND} ${integerInWords(fraction, indian)} ${digits === 2 ? "Paise" : ""}`.trimEnd() : "";
  const sign = minor < 0 ? "Minus " : "";
  return `${sign}${name} ${integerInWords(whole, indian)}${indian ? fractionText : fraction > 0 ? ` ${AND} ${fraction}/${factor}` : ""} ${ONLY}`;
}
