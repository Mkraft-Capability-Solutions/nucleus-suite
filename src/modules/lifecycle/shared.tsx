"use client";

import { useCallback, type ReactNode } from "react";
import { useHRMS } from "@/context/HRMSContext";
import { useTranslation } from "@/context/I18nContext";
import { ui } from "@/design/redesign/ui";
import { dateLabel } from "./format";
import styles from "./Lifecycle.module.css";

/** Namespaces of the lifecycle strings (src/locales/<lang>/interface.json). */
export const LC = {
  common: "modules.Lifecycle.Common",
  workspace: "modules.Lifecycle.Workspace",
  joiners: "modules.Lifecycle.Joiners",
  exits: "modules.Lifecycle.Exits",
  templates: "modules.Lifecycle.Templates",
  forms: "modules.Lifecycle.Forms",
} as const;

/** Translate within one lifecycle namespace. */
export function useLc(namespace: keyof typeof LC) {
  const { t, locale } = useTranslation();
  const tr = useCallback((key: string, params?: Record<string, string | number>) => t(LC[namespace], key, params), [t, namespace]);
  /** Common-namespace lookup (owner names, states) from any screen. */
  const common = useCallback((key: string, fallback?: string) => (fallback === undefined ? t(LC.common, key) : t(LC.common, key, fallback)), [t]);
  const date = useCallback((value: string | null | undefined) => dateLabel(locale, value), [locale]);
  const number = useCallback((value: number) => new Intl.NumberFormat(locale || undefined).format(value), [locale]);
  return { tr, common, date, number, locale };
}

/** An owner's display name: its locale key, else the stored code. */
export function useOwnerLabel() {
  const { common } = useLc("common");
  return useCallback((code: string | null | undefined) => (code ? common(`owner_${code}`, code) : common("owner_unknown")), [common]);
}

/** A row of figures with dividers (not cards): label, value and an optional note. */
export function StatStrip({ items, label }: { items: Array<{ label: string; value: ReactNode }>; label: string }) {
  return (
    <dl className={styles.stats} aria-label={label}>
      {items.map((item) => (
        <div key={item.label} className={styles.stat}>
          <dt className={styles.statLabel}>{item.label}</dt>
          <dd className={styles.statValue}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Single-choice filter as pills (each is a toggle button). */
export function FilterPills<T extends string>({ value, onChange, options, label }: { value: T; onChange: (value: NoInfer<T>) => void; options: Array<{ value: NoInfer<T>; label: string }>; label: string }) {
  return (
    <div className={ui.pills} role="group" aria-label={label}>
      {options.map((option) => (
        <button key={option.value} type="button" className={ui.pill} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>
      ))}
    </div>
  );
}

/** The workspace toast (shared with every classic screen). */
export function useNotify() {
  const { showToast } = (useHRMS() ?? {}) as { showToast?: (title: string, message: string, type?: string) => void };
  return {
    success: (title: string, message: string) => showToast?.(title, message, "success"),
    error: (title: string, message: string) => showToast?.(title, message, "error"),
  };
}
