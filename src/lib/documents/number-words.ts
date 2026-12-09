import type { DocumentLabels } from "./labels";

/**
 * An amount in words from integer minor units: "Rupees One Lakh Twenty Three Thousand ... and Fifty Paise only".
 * INR uses lakh/crore grouping; every other currency uses thousand/million/billion. Wording comes from the
 * locale's `words` block; the digit count of the currency decides how the minor part is derived.
 */
export function amountInWords(minor: number, currency: string, digits: number, words: DocumentLabels["words"]): string {
  if (!Number.isFinite(minor)) return "";
  const negative = minor < 0;
  const abs = Math.abs(Math.trunc(minor));
  const scale = 10 ** digits;
  const major = Math.floor(abs / scale);
  const fraction = abs % scale;
  const units = (words.currency as Record<string, { major: string; minor: string } | undefined>)[currency] ?? { major: currency, minor: "" };

  const below100 = (n: number): string => (n < 20 ? words.ones[n] ?? "" : `${words.tens[Math.floor(n / 10)] ?? ""}${n % 10 ? ` ${words.ones[n % 10]}` : ""}`);
  const below1000 = (n: number): string => {
    const hundreds = Math.floor(n / 100);
    const rest = n % 100;
    return [hundreds ? `${words.ones[hundreds]} ${words.hundred}` : "", rest ? below100(rest) : ""].filter(Boolean).join(" ");
  };
  const spell = (n: number): string => {
    if (n === 0) return words.zero;
    const parts: string[] = [];
    if (currency === "INR") {
      let rest = n;
      const crore = Math.floor(rest / 10_000_000); rest %= 10_000_000;
      const lakh = Math.floor(rest / 100_000); rest %= 100_000;
      const thousand = Math.floor(rest / 1000); rest %= 1000;
      if (crore) parts.push(`${spell(crore)} ${words.crore}`);
      if (lakh) parts.push(`${below100(lakh)} ${words.lakh}`);
      if (thousand) parts.push(`${below100(thousand)} ${words.thousand}`);
      if (rest) parts.push(below1000(rest));
    } else {
      let rest = n;
      const billion = Math.floor(rest / 1e9); rest %= 1e9;
      const million = Math.floor(rest / 1e6); rest %= 1e6;
      const thousand = Math.floor(rest / 1000); rest %= 1000;
      if (billion) parts.push(`${below1000(billion)} ${words.billion}`);
      if (million) parts.push(`${below1000(million)} ${words.million}`);
      if (thousand) parts.push(`${below1000(thousand)} ${words.thousand}`);
      if (rest) parts.push(below1000(rest));
    }
    return parts.join(" ");
  };

  const majorText = `${units.major} ${spell(major)}`.trim();
  const minorValue = digits === 2 ? fraction : digits === 0 ? 0 : fraction;
  const minorText = minorValue > 0 && units.minor ? ` ${words.and} ${spell(minorValue)} ${units.minor}` : "";
  return `${negative ? "-" : ""}${majorText}${minorText} ${words.only}`.trim();
}
