"use client";

import { Check, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cx, toneAttrs, type DialogHue, type DialogTone } from "./DialogFrame";
import styles from "./DialogKit.module.css";

/** Interactive parts of the dialog kit. All labels arrive translated through props. */

export type Choice<T extends string> = {
  value: T;
  label: string;
  description?: ReactNode;
  /** Small line under the label: a balance, a count, a due date. */
  meta?: ReactNode;
  icon?: LucideIcon;
  tone?: DialogTone;
  hue?: DialogHue;
  disabled?: boolean;
};

/**
 * A radio group drawn as cards — for the one choice that shapes the rest of the form (type, decision, plan).
 * size "sm": compact rows (decisions, 2–4 options); "md": cards; "lg": wide cards with a description.
 */
export function ChoiceCards<T extends string>({ name, options, value, onChange, labelledBy, describedBy, firstId, size = "md", invalid }: {
  name: string;
  options: ReadonlyArray<Choice<T>>;
  value: T | "" | null;
  onChange: (value: T) => void;
  labelledBy: string;
  describedBy?: string;
  /** id for the first radio, so a label or an error summary can focus the group. */
  firstId?: string;
  size?: "sm" | "md" | "lg";
  invalid?: boolean;
}) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} aria-describedby={describedBy} aria-invalid={invalid || undefined} className={styles.choiceGrid} data-size={size}>
      {options.map((option, index) => {
        const selected = option.value === value;
        const Icon = option.icon;
        const tick = <span className={styles.choiceTick} aria-hidden="true"><Check size={13} strokeWidth={3} /></span>;
        const text = (
          <span className={styles.choiceText}>
            <span className={styles.choiceLabel}>{option.label}</span>
            {option.description ? <span className={styles.choiceDescription}>{option.description}</span> : null}
          </span>
        );
        return (
          <label key={option.value} className={cx(styles.choice, styles.toned)} {...toneAttrs(option.tone, option.hue)} data-selected={selected} data-disabled={option.disabled || undefined}>
            <input type="radio" id={index === 0 ? firstId : undefined} name={name} value={option.value} checked={selected} disabled={option.disabled} onChange={() => onChange(option.value)} />
            {size === "sm" ? (
              <>
                {Icon ? <span className={styles.choiceIcon} aria-hidden="true"><Icon size={16} /></span> : null}
                {text}
                {tick}
              </>
            ) : (
              <>
                <span className={styles.choiceTop}>
                  {Icon ? <span className={styles.choiceIcon} aria-hidden="true"><Icon size={18} /></span> : <span />}
                  {tick}
                </span>
                {text}
                {option.meta ? <span className={styles.choiceMeta}>{option.meta}</span> : null}
              </>
            )}
          </label>
        );
      })}
    </div>
  );
}

export type Segment<T extends string> = { value: T; label: string; icon?: LucideIcon; disabled?: boolean };

/** Two to four mutually exclusive options on one track; "field" height lines up with FilledField. */
export function Segmented<T extends string>({ name, legend, hideLegend = false, options, value, onChange, hint, size = "field", tone, hue }: {
  name: string;
  legend: ReactNode;
  hideLegend?: boolean;
  options: ReadonlyArray<Segment<T>>;
  value: T;
  onChange: (value: T) => void;
  hint?: ReactNode;
  size?: "field" | "compact";
  tone?: DialogTone;
  hue?: DialogHue;
}) {
  return (
    <fieldset className={cx(styles.segment, styles.toned)} {...toneAttrs(tone, hue)}>
      <legend className={hideLegend ? styles.srOnly : styles.fieldLabel}>{legend}</legend>
      <div className={styles.segmentTrack} data-size={size}>
        {options.map((option) => {
          const Icon = option.icon;
          return (
            <label key={option.value} className={styles.segmentOption}>
              <input type="radio" name={name} value={option.value} checked={value === option.value} disabled={option.disabled} onChange={() => onChange(option.value)} />
              <span className={styles.segmentFace}>
                {Icon ? <Icon size={16} aria-hidden="true" /> : null}
                <span>{option.label}</span>
              </span>
            </label>
          );
        })}
      </div>
      {hint ? <p className={styles.hint}>{hint}</p> : null}
    </fieldset>
  );
}

/** Initials for an avatar: first and last word, locale-aware upper case. */
export function initials(name: string, locale?: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const letters = parts.length > 1 ? [parts[0], parts[parts.length - 1]] : parts;
  return letters.map((part) => Array.from(part ?? "")[0] ?? "").join("").toLocaleUpperCase(locale || undefined);
}

/** Who a popup is about: avatar initials, name, and a meta line (code · department · role). */
export function PersonChip({ id, label, name, meta, locale, loading, loadingText, missingText, tone, hue }: {
  id?: string;
  /** Accessible name of the chip, e.g. "Employee". */
  label: string;
  name: string | null;
  meta?: ReadonlyArray<string | null | undefined>;
  locale?: string;
  loading?: boolean;
  loadingText?: string;
  missingText?: string;
  tone?: DialogTone;
  hue?: DialogHue;
}) {
  if (!name) {
    return (
      <div className={styles.person} id={id} tabIndex={-1} aria-label={label}>
        <p className={loading ? styles.personMeta : styles.personMissing}>{loading ? loadingText : missingText}</p>
      </div>
    );
  }
  const line = (meta ?? []).filter((value): value is string => Boolean(value)).join(" · ");
  return (
    <div className={cx(styles.person, styles.toned)} {...toneAttrs(tone, hue)} id={id} tabIndex={-1} aria-label={label}>
      <span className={styles.avatar} aria-hidden="true">{initials(name, locale)}</span>
      <span className={styles.personText}>
        <span className={styles.personName} title={name}>{name}</span>
        {line ? <span className={styles.personMeta} title={line}>{line}</span> : null}
      </span>
    </div>
  );
}

/** − value + for small quantities (days, units, hours); the input stays editable. */
export function NumberStepper({ id, value, onChange, step = 1, min, max, decrementLabel, incrementLabel, invalid, describedBy, inputMode = "decimal" }: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  step?: number;
  min?: number;
  max?: number;
  decrementLabel: string;
  incrementLabel: string;
  invalid?: boolean;
  describedBy?: string;
  inputMode?: "decimal" | "numeric";
}) {
  const current = Number(value);
  const valid = value.trim() !== "" && Number.isFinite(current);
  const clamp = (next: number) => Math.min(max ?? Number.POSITIVE_INFINITY, Math.max(min ?? Number.NEGATIVE_INFINITY, next));
  const nudge = (direction: 1 | -1) => {
    const base = valid ? current : (min ?? 0);
    const next = clamp(Math.round((base + direction * step) / step) * step);
    onChange(String(next));
  };
  return (
    <div className={styles.stepper}>
      <button type="button" onClick={() => nudge(-1)} disabled={valid && min !== undefined && current <= min} aria-label={decrementLabel} aria-controls={id}>−</button>
      <input id={id} type="number" inputMode={inputMode} step={step} min={min} max={max} value={value} aria-invalid={invalid || undefined} aria-describedby={describedBy}
        onChange={(event) => onChange(event.target.value)} />
      <button type="button" onClick={() => nudge(1)} disabled={valid && max !== undefined && current >= max} aria-label={incrementLabel} aria-controls={id}>+</button>
    </div>
  );
}

export type RailStep = { id: string; label: string; state: "done" | "current" | "todo" | "error" };

/** Wizard progress: one bar per step; done steps (and the current one) can be revisited. */
export function WizardRail({ steps, label, onStep, stepLabel }: {
  steps: ReadonlyArray<RailStep>;
  /** Accessible name of the list, e.g. "Steps". */
  label: string;
  onStep?: (id: string) => void;
  /** Accessible text per step, e.g. t("…step_of", "Step {n} of {total}: {label}"). */
  stepLabel: (index: number, step: RailStep) => string;
}) {
  return (
    <ol className={styles.rail} aria-label={label}>
      {steps.map((step, index) => (
        <li key={step.id} className={styles.railStep} data-state={step.state} aria-current={step.state === "current" ? "step" : undefined}>
          <span className={styles.railBar} aria-hidden="true" />
          <button type="button" className={styles.railButton} disabled={!onStep || step.state === "todo"} onClick={() => onStep?.(step.id)} aria-label={stepLabel(index, step)}>
            <span className={styles.railNum} aria-hidden="true">{step.state === "done" ? <Check size={12} strokeWidth={3} /> : index + 1}</span>
            <span>{step.label}</span>
          </button>
        </li>
      ))}
    </ol>
  );
}
