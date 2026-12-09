import ar from "@/locales/ar/documents.json";
import bn from "@/locales/bn/documents.json";
import de from "@/locales/de/documents.json";
import en from "@/locales/en/documents.json";
import es from "@/locales/es/documents.json";
import fr from "@/locales/fr/documents.json";
import hi from "@/locales/hi/documents.json";
import ja from "@/locales/ja/documents.json";
import mr from "@/locales/mr/documents.json";
import ta from "@/locales/ta/documents.json";
import te from "@/locales/te/documents.json";

/** Generated-document copy (payslip, letter, amount in words) from `src/locales/<lang>/documents.json`. */
export type DocumentLabels = typeof en;

const BY_LANGUAGE: Record<string, DocumentLabels> = { en, hi, mr, ta, te, bn, es, fr, de, ja, ar };

/** The label set for a BCP 47 locale ("en-IN" -> en); unknown languages fall back to English. */
export function documentLabels(locale: string | null | undefined): DocumentLabels {
  const language = (locale ?? "en").split("-")[0]?.toLowerCase() ?? "en";
  return BY_LANGUAGE[language] ?? en;
}

/** Substitutes `{name}` placeholders. Messages here carry no plural or select forms. */
export function fill(message: string, values: Record<string, string | number>): string {
  return message.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
}
