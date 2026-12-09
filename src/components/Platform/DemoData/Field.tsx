"use client";

import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";
import type { FieldError } from "./options";
import type { DemoT } from "./i18n";
import styles from "./DemoData.module.css";

export const fieldId = (name: string) => `demo-data-${name}`;

/** Localised text of a field validation error, for `FilledField`'s `error` prop. */
export const errorText = (k: DemoT, error: FieldError | undefined) => (error ? k(error.key, error.params) : undefined);

export function StateLine({ tone, children }: { tone: "loading" | "empty"; children: ReactNode }) {
  return (
    <p className={styles.state} role="status" aria-live="polite">
      {tone === "loading" && <Loader2 size={16} aria-hidden="true" className={styles.spin} />}
      {children}
    </p>
  );
}

export function ErrorBox({ message, onRetry, retryLabel }: { message: string | null; onRetry?: () => void; retryLabel?: string }) {
  if (!message) return null;
  return (
    <div className={styles.alert} role="alert">
      <p className={styles.code}>{message}</p>
      {onRetry && retryLabel && <button type="button" className={styles.btnGhost} onClick={onRetry}>{retryLabel}</button>}
    </div>
  );
}

export const errorFor = (errors: readonly FieldError[], field: string) => errors.find((error) => error.field === field);
