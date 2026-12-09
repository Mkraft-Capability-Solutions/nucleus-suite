/**
 * Single source for how the UI renders a value the record does not hold.
 * Owner rule: never a bare dash ("-", "–", "—") and never a misleading 0 — always an
 * honest, localised marker. Pure (no React) so formatters, CSV builders and hooks share it.
 */
import { getMessagesForLocale, translate } from "@/lib/i18n";

/** Locale keys (namespace `common`) for the two honest markers. */
export const MISSING_KEYS = {
  not_available: "common.not_available",
  not_set: "common.not_set",
} as const;

export type MissingKind = keyof typeof MISSING_KEYS;

const FALLBACKS: Record<MissingKind, string> = { not_available: "Not available", not_set: "Not set" };

/** Minimal translator shape (`t(key, fallback)`) satisfied by `useTranslation().t` and `useT().t`. */
export type MissingTranslate = (key: string, fallback: string) => string;

/** True when a value carries nothing displayable (null, undefined, blank text, NaN). */
export function isMissing(value: unknown): value is null | undefined | "" {
  if (value === null || value === undefined) return true;
  if (typeof value === "string") return value.trim() === "";
  if (typeof value === "number") return !Number.isFinite(value);
  return false;
}

/** The localised marker text for a missing value. */
export function missingLabel(t: MissingTranslate, kind: MissingKind = "not_available"): string {
  return t(MISSING_KEYS[kind], FALLBACKS[kind]);
}

/** `value` as text, or the localised marker when it is missing. */
export function displayOrMissing(t: MissingTranslate, value: unknown, kind: MissingKind = "not_available"): string {
  return isMissing(value) ? missingLabel(t, kind) : String(value);
}

/** The page's resolved language (set on <html lang> by the i18n provider); undefined outside the browser. */
function documentLocale(): string | undefined {
  return typeof document === "undefined" ? undefined : document.documentElement.lang || undefined;
}

/**
 * The localised marker for pure helpers that format values outside a component (no hook in reach).
 * Pass the locale when the caller has it; otherwise the page language is used.
 */
export function missingText(locale?: string | null, kind: MissingKind = "not_available"): string {
  return translate(getMessagesForLocale(locale || documentLocale() || ""), MISSING_KEYS[kind], FALLBACKS[kind]);
}
