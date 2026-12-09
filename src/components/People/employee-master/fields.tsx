"use client";

import type { ReactNode } from "react";
import { useTranslation } from "@/context/I18nContext";
import styles from "../EmployeeMasterPanel.module.css";
import { FilledFieldFrame } from "@/components/Common/FilledField";
import { countdownTone, daysUntil, type IssueCode } from "./model";
import { isoOptions } from "./iso";

export const NS = "components.People.EmployeeMaster";

/** Field id used for the label, the control and the error (and for focusing the first error). */
export const fieldId = (path: string) => `employee-master-${path.replace(/[^A-Za-z0-9_-]/g, "-")}`;

type FieldProps = { path: string; label: string; required?: boolean; error?: IssueCode; hint?: ReactNode; children: (aria: ControlAria) => ReactNode };
export type ControlAria = { id: string; className?: string; placeholder?: string; "aria-invalid": boolean | undefined; "aria-describedby"?: string; "aria-required"?: boolean };

/** Filled field with a floating label + linked error/hint. Required fields show *; optional ones say so. */
export function FormField({ path, label, required = false, error, hint, children }: FieldProps) {
  const { t } = useTranslation();
  const id = fieldId(path);
  const text = required ? label : <>{label} <span>{t(`${NS}.optional`)}</span></>;
  return (
    <FilledFieldFrame id={id} label={text} required={required} error={error ? t(`${NS}.issue_${error}`) : undefined} hint={hint}>
      {({ required: _required, ...control }) => children(control)}
    </FilledFieldFrame>
  );
}

export function IsoSelect({ aria, kind, codes, value, onChange }: {
  aria: ControlAria; kind: "region" | "currency"; codes: readonly string[]; value: string; onChange: (value: string) => void;
}) {
  const { t, locale } = useTranslation();
  return (
    <select className={styles.control} {...aria} value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">{t(`${NS}.none_option`)}</option>
      {isoOptions(codes, kind, locale, value).map((option) => <option key={option.code} value={option.code}>{option.label}</option>)}
    </select>
  );
}

export function TextInput({ aria, value, onChange, type = "text", maxLength, step, autoComplete = "off" }: {
  aria: ControlAria; value: string; onChange: (value: string) => void; type?: "text" | "date" | "number" | "password"; maxLength?: number; step?: string; autoComplete?: string;
}) {
  return (
    <input className={styles.control} {...aria} type={type} value={value} maxLength={maxLength} step={step} autoComplete={autoComplete}
      inputMode={type === "number" ? "decimal" : undefined} onChange={(event) => onChange(event.target.value)} />
  );
}

/** Read-only label/value row; empty values render the localized "not recorded" state. */
/** `hideEmpty` leaves out a row that does not apply to this employee (a visa for someone working at home) instead of showing it blank. */
export function ViewItem({ label, value, hideEmpty = false }: { label: string; value: ReactNode | null | undefined; hideEmpty?: boolean }) {
  const { t } = useTranslation();
  const empty = value === null || value === undefined || value === "";
  if (empty && hideEmpty) return null;
  return (
    <div className={styles.dlItem}>
      <dt className={styles.dt}>{label}</dt>
      <dd className={empty ? `${styles.dd} ${styles.ddEmpty}` : styles.dd}>{empty ? t(`${NS}.not_recorded`) : value}</dd>
    </div>
  );
}

/** Calendar date in the viewer's locale (dates are stored as plain YYYY-MM-DD, rendered in UTC so they never shift). */
export function useDateText() {
  const { locale } = useTranslation();
  return (value: string | null | undefined) => {
    if (!value) return null;
    const date = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(date.getTime())) return value;
    return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(date);
  };
}

/** Expiry countdown pill: ≤15 days danger, ≤30 warning, expired danger. */
export function ExpiryPill({ expiry, today }: { expiry: string | null; today: string }) {
  const { t } = useTranslation();
  if (!expiry) return null;
  const days = daysUntil(expiry, today);
  if (days === null) return null;
  const tone = countdownTone(days);
  const text = tone === "expired" ? t(`${NS}.countdown_expired`, { days: Math.abs(days) }) : t(`${NS}.countdown_days`, { days });
  return <span className={`${styles.pill} ${styles[`pill_${tone}`]}`} role="status">{text}</span>;
}
