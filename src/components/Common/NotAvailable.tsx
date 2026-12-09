"use client";

import { useTranslation } from "@/context/I18nContext";
import { missingLabel, type MissingKind, type MissingTranslate } from "@/lib/display/missing";

/** Honest, localised marker for a value the record does not hold (never a bare dash). */
export default function NotAvailable({ reason, kind = "not_available", className }: { reason?: string; kind?: MissingKind; className?: string }) {
  const { t } = useTranslation();
  const label = missingLabel(t as unknown as MissingTranslate, kind);
  return <span className={className} title={reason} aria-label={reason ? `${label}: ${reason}` : label}>{label}</span>;
}

/** Shorthand for a field the user has not filled in yet. */
export function NotSet({ reason, className }: { reason?: string; className?: string }) {
  return <NotAvailable kind="not_set" reason={reason} className={className} />;
}
