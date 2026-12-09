"use client";

import { ArrowRight, CircleCheck } from "lucide-react";
import styles from "../EmployeeCreationWizard.module.css";

/**
 * "Next field to fill": names the next required empty (or invalid) field and jumps to it. When
 * nothing is left it turns into a quiet "all required fields complete" confirmation.
 */
export default function NextFieldButton({ label, caption, doneText, shortcut, onClick }: {
  /** Label of the next field, or "" when every required field is complete. */
  label: string;
  caption: string;
  doneText: string;
  shortcut: string;
  onClick: () => void;
}) {
  if (!label) {
    return (
      <span className={`${styles.nextField} ${styles.nextFieldDone}`} role="status">
        <CircleCheck size={18} aria-hidden="true" />
        <span className={styles.nextFieldText}>{doneText}</span>
      </span>
    );
  }
  return (
    <button type="button" className={styles.nextField} onClick={onClick} aria-keyshortcuts="Alt+N" title={shortcut}>
      <span className={styles.nextFieldText}>
        <span className={styles.nextFieldCaption}>{caption}</span>
        <span className={styles.nextFieldLabel}>{label}</span>
      </span>
      <ArrowRight size={16} aria-hidden="true" className={styles.flipRtl} />
    </button>
  );
}
