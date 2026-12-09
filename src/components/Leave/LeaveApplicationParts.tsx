"use client";

import { Check, CircleAlert, CircleCheck, LoaderCircle, SlidersHorizontal, Sun, Sunrise, Sunset, Undo2, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import styles from "./LeaveApplication.module.css";
import type { LeaveEmployee, Translate } from "./leave-client";
import { DAY_STEP, MAX_REQUEST_DAYS, type LeaveDraft } from "./leave-validation";

/** Presentational parts of the apply-for-leave dialog; state lives in LeaveApplicationDialog. */

const NS = "components.Leave.LeaveApplicationDialog";

/** A numbered section heading that turns into a tick once the section is complete. */
export function StepHead({ id, step, done, children }: { id: string; step: number; done: boolean; children: ReactNode }) {
  return (
    <h3 id={id} className={styles.sectionHead}>
      <span className={styles.step} data-done={done} aria-hidden="true">{done ? <Check size={13} strokeWidth={3} /> : step}</span>
      {children}
    </h3>
  );
}

function initials(name: string, locale: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts;
  return letters.map((part) => Array.from(part)[0] ?? "").join("").toLocaleUpperCase(locale || undefined);
}

/** Who the leave is for, when the person applies for themselves. */
export function WhoChip({ employee, loading, t, locale }: { employee: LeaveEmployee | null; loading: boolean; t: Translate; locale: string }) {
  if (!employee) {
    return (
      <div className={styles.who} id="leave-apply-employee" tabIndex={-1}>
        <p className={loading ? styles.whoMeta : styles.whoMissing}>
          {loading ? t(`${NS}.text_loading`, "Loading…") : t(`${NS}.text_no_employee`, "Your login is not linked to an employee record")}
        </p>
      </div>
    );
  }
  const meta = [employee.employeeCode, employee.department].filter((value): value is string => Boolean(value));
  return (
    <div className={styles.who} id="leave-apply-employee" tabIndex={-1} aria-label={t(`${NS}.label_employee`, "Employee")}>
      <span className={styles.avatar} aria-hidden="true">{initials(employee.name, locale)}</span>
      <span className={styles.whoText}>
        <span className={styles.whoName} title={employee.name}>{employee.name}</span>
        <span className={styles.whoMeta}>{meta.join(" · ")}</span>
      </span>
    </div>
  );
}

const DURATIONS: ReadonlyArray<{ value: LeaveDraft["duration"]; icon: LucideIcon; key: string; fallback: string }> = [
  { value: "full", icon: Sun, key: "option_full_day", fallback: "Full day" },
  { value: "first_half", icon: Sunrise, key: "option_first_half", fallback: "First half" },
  { value: "second_half", icon: Sunset, key: "option_second_half", fallback: "Second half" },
];

/** Full day or one half, as a segmented control; halves only for a single date and when the leave type allows them. */
export function DurationControl({ value, onChange, singleDay, allowHalfDay, t }: {
  value: LeaveDraft["duration"];
  onChange: (value: LeaveDraft["duration"]) => void;
  singleDay: boolean;
  allowHalfDay: boolean;
  t: Translate;
}) {
  const hint = !singleDay
    ? t(`${NS}.text_half_single`, "Half days apply to a single date.")
    : !allowHalfDay
      ? t(`${NS}.text_half_not_allowed`, "Half days are not allowed for this leave type.")
      : null;
  return (
    <fieldset className={styles.segment} aria-describedby={hint ? "leave-apply-duration-hint" : undefined}>
      <legend className={styles.srOnly}>{t(`${NS}.label_duration`, "Duration")}</legend>
      <div className={styles.segmentTrack}>
        {DURATIONS.map((option) => {
          const Icon = option.icon;
          return (
            <label key={option.value} className={styles.segmentOption}>
              <input
                type="radio"
                name="leave-apply-duration"
                value={option.value}
                checked={value === option.value}
                disabled={option.value !== "full" && (!singleDay || !allowHalfDay)}
                onChange={() => onChange(option.value)}
              />
              <span className={styles.segmentFace}><Icon size={16} aria-hidden="true" />{t(`${NS}.${option.key}`, option.fallback)}</span>
            </label>
          );
        })}
      </div>
      {hint && <p id="leave-apply-duration-hint" className={styles.hint}>{hint}</p>}
    </fieldset>
  );
}

/** The applicant's own day count (SCR-030 manual quantity), behind an "Adjust days" link while the calendar count stands. */
export function DaysOverride({ open, value, canReset, error, onOpen, onChange, onReset, t }: {
  open: boolean;
  value: string;
  canReset: boolean;
  error: string | undefined;
  onOpen: () => void;
  onChange: (value: string) => void;
  onReset: () => void;
  t: Translate;
}) {
  if (!open) {
    return (
      <div className={styles.adjust}>
        <button type="button" className={styles.linkButton} onClick={onOpen}>
          <SlidersHorizontal size={14} aria-hidden="true" />
          {t(`${NS}.button_adjust`, "Adjust days")}
        </button>
      </div>
    );
  }
  const days = Number(value);
  const current = Number.isFinite(days) ? days : 0;
  return (
    <div className={styles.adjust}>
      <label htmlFor="leave-apply-days" className={styles.adjustLabel}>{t(`${NS}.label_days`, "Days to debit")}</label>
      <div className={styles.stepper}>
        <button type="button" aria-label={t(`${NS}.aria_decrease`, "Decrease by half a day")} disabled={current <= DAY_STEP} onClick={() => onChange(String(Math.max(DAY_STEP, current - DAY_STEP)))}>−</button>
        <input
          id="leave-apply-days"
          type="number"
          inputMode="decimal"
          min={DAY_STEP}
          max={MAX_REQUEST_DAYS}
          step={DAY_STEP}
          value={value}
          aria-required="true"
          aria-invalid={Boolean(error)}
          aria-describedby="leave-apply-days-msg"
          onChange={(event) => onChange(event.target.value)}
        />
        <button type="button" aria-label={t(`${NS}.aria_increase`, "Increase by half a day")} disabled={current >= MAX_REQUEST_DAYS} onClick={() => onChange(String(Math.min(MAX_REQUEST_DAYS, current + DAY_STEP)))}>+</button>
        {canReset && (
          <button type="button" className={styles.linkButton} onClick={onReset}>
            <Undo2 size={14} aria-hidden="true" />
            {t(`${NS}.button_reset_days`, "Use calendar count")}
          </button>
        )}
      </div>
      <p id="leave-apply-days-msg" className={error ? styles.fieldError : styles.hint}>
        {error ?? t(`${NS}.text_days_help`, "Exclude weekly offs and holidays that do not count against leave.")}
      </p>
    </div>
  );
}

export type FootTone = "idle" | "loading" | "block" | "ready" | "manual" | "failed";

const FOOT_ICON: Partial<Record<FootTone, LucideIcon>> = { loading: LoaderCircle, block: CircleAlert, failed: CircleAlert, ready: CircleCheck };

/** One sentence saying what submitting will do, or why it cannot yet; announced politely as it changes. */
export function FootSummary({ tone, text }: { tone: FootTone; text: string }) {
  const Icon = FOOT_ICON[tone];
  return (
    <p className={styles.footSummary} data-tone={tone === "failed" ? "block" : tone} role={tone === "failed" ? "alert" : "status"}>
      {Icon && <Icon size={16} aria-hidden="true" />}
      <span>{text}</span>
    </p>
  );
}
