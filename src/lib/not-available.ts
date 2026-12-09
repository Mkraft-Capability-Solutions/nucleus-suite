import { missingText } from "@/lib/display/missing";

/** Localised "Not available" text for pure helpers that format values outside a component (no hook available). */
export function notAvailableText(locale?: string | null): string {
  return missingText(locale, "not_available");
}
