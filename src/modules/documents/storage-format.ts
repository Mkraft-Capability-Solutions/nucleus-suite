import type { ApiDetail } from "./data";

type Translate = (key: string, params?: Record<string, string | number>) => string;

const UNITS = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;

/** A byte count as a locale-aware size ("2.5 MB"), using Intl unit formatting. */
export function formatStorage(bytes: number, locale: string): string {
  let value = Math.max(0, bytes);
  let index = 0;
  while (value >= 1024 && index < UNITS.length - 1) { value /= 1024; index += 1; }
  return new Intl.NumberFormat(locale || undefined, { style: "unit", unit: UNITS[index], unitDisplay: "short", maximumFractionDigits: index === 0 ? 0 : 1 }).format(value);
}

/**
 * The localized message for a quota or size problem (details[].messageKey with `used` and `limit`), or null when the
 * problem is not catalogued and the caller should show the server's message.
 */
export function localizedUploadError(error: { details: ReadonlyArray<ApiDetail> }, t: Translate, locale: string): string | null {
  const detail = error.details.find((entry) => entry.messageKey && typeof entry.used === "number" && typeof entry.limit === "number");
  if (!detail?.messageKey) return null;
  return t(detail.messageKey, { used: formatStorage(detail.used ?? 0, locale), limit: formatStorage(detail.limit ?? 0, locale) });
}
