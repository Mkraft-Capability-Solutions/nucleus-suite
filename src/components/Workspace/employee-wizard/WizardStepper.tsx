"use client";

import { useRef, type KeyboardEvent } from "react";
import { Check, type LucideIcon } from "lucide-react";
import { FilledField } from "@/components/Common/FilledField";
import { hueStyle, pctStyle } from "./sectionMeta";
import styles from "../EmployeeCreationWizard.module.css";

export type StepperItem = {
  id: string;
  label: string;
  /** Short status under the label ("4 to do", "Complete", "2 rows"). */
  state: string;
  tone: "todo" | "done" | "idle";
  disabled: boolean;
  /** Required-field completion of the step, 0–100 (omitted for steps without fields). */
  pct?: number;
  /** Step icon and its hue token. */
  icon?: { icon: LucideIcon; hue: string; wash: string };
};

/**
 * Vertical progress rail for the whole wizard (resume, the review groups, submit), each step with its
 * icon, status and completion bar. Arrow keys, Home and End move focus between steps; Enter or Space
 * opens one. Narrow screens get a compact
 * "step n of total" heading, a progress bar and a select with every step and its status.
 */
export default function WizardStepper({ items, activeId, label, stepOf, onSelect }: {
  items: readonly StepperItem[];
  activeId: string;
  label: string;
  stepOf: (n: number, total: number) => string;
  onSelect: (id: string) => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  const activeIndex = Math.max(0, items.findIndex((item) => item.id === activeId));
  const active = items[activeIndex];

  const onKeyDown = (event: KeyboardEvent<HTMLOListElement>) => {
    const buttons = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") ?? []);
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (current < 0 || buttons.length === 0) return;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const backward = rtl ? "ArrowRight" : "ArrowLeft";
    let next = -1;
    if (event.key === forward || event.key === "ArrowDown") next = (current + 1) % buttons.length;
    else if (event.key === backward || event.key === "ArrowUp") next = (current - 1 + buttons.length) % buttons.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = buttons.length - 1;
    if (next < 0) return;
    event.preventDefault();
    buttons[next]?.focus();
  };

  return (
    <nav className={styles.stepper} aria-label={label}>
      <div className={styles.stepCompact}>
        <span className={styles.stepCompactOf} aria-live="polite">{stepOf(activeIndex + 1, items.length)}</span>
        <progress className={styles.stepBar} max={items.length} value={activeIndex + 1} aria-hidden="true" />
        <FilledField as="select" compact id="ecw-steps" label={label} value={active?.id ?? ""} onChange={(e) => onSelect(e.target.value)}>
          {items.map((item) => <option key={item.id} value={item.id} disabled={item.disabled}>{item.label} · {item.state}</option>)}
        </FilledField>
      </div>
      <ol ref={listRef} className={styles.steps} onKeyDown={onKeyDown}>
        {items.map((item, position) => {
          const on = item.id === activeId;
          const Icon = item.icon?.icon;
          const done = item.tone === "done" && !on;
          return (
            <li key={item.id} className={styles.stepItem}>
              <button type="button" className={`${styles.stepBtn} ${on ? styles.stepOn : ""}`} aria-current={on ? "step" : undefined}
                disabled={item.disabled} onClick={() => onSelect(item.id)}>
                <span className={`${styles.stepNum} ${done ? styles.stepNumDone : ""} ${Icon && !done && !on ? styles.stepNumHue : ""}`} aria-hidden="true"
                  style={item.icon ? hueStyle(item.icon) : undefined}>
                  {done ? <Check size={14} /> : Icon ? <Icon size={15} /> : position + 1}
                </span>
                <span className={styles.stepText}>
                  <span className={styles.stepName} title={item.label}>{item.label}</span>
                  <span className={`${styles.stepState} ${item.tone === "todo" ? styles.tone_todo : ""}`}>{item.state}</span>
                  {item.pct !== undefined && (
                    <span className={styles.stepMeter} aria-hidden="true"><span className={styles.stepMeterFill} style={pctStyle(item.pct)} /></span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
