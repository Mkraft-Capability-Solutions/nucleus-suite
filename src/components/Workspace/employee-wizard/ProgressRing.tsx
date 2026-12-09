import styles from "../EmployeeCreationWizard.module.css";

const RADIUS = 26;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

/** Completion ring (0–100). The percentage is the accessible name; the SVG is decorative. */
export default function ProgressRing({ pct, label, size = "md" }: { pct: number; label: string; size?: "sm" | "md" }) {
  const clamped = Math.max(0, Math.min(100, Math.round(pct)));
  return (
    <span className={`${styles.ring} ${size === "sm" ? styles.ringSm : ""} ${clamped === 100 ? styles.ringDone : ""}`} role="img" aria-label={label}>
      <svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">
        <circle className={styles.ringTrack} cx="32" cy="32" r={RADIUS} />
        <circle className={styles.ringValue} cx="32" cy="32" r={RADIUS} strokeDasharray={CIRCUMFERENCE} strokeDashoffset={CIRCUMFERENCE * (1 - clamped / 100)} />
      </svg>
      <span className={styles.ringText} aria-hidden="true">{label}</span>
    </span>
  );
}
