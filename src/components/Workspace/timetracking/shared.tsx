"use client";

import type { ReactNode } from "react";
import { ChevronLeft, ChevronRight, RefreshCw } from "lucide-react";
import type { Resource } from "../attendance/useResource";
import styles from "./TimeTracking.module.css";
import type { Text } from "./format";
import OverflowTabs, { overflowTabLabelClass } from "@/components/Common/OverflowTabs";

/** Loading skeleton / error with retry for a resource that is not ready; nothing once it is. */
export function ResourceState<T>({ state, tx, onRetry, loadingKey }: { state: Resource<T>; tx: Text; onRetry: () => void; loadingKey: string }) {
  if (state.status === "ready" || state.status === "idle") return null;
  if (state.status === "error") {
    return (
      <div className={styles.errorNote} role="alert">
        <span>{state.message}</span>
        <button type="button" className={`${styles.btnSecondary} ${styles.small}`} onClick={onRetry}><RefreshCw size={14} aria-hidden="true" />{tx("retry")}</button>
      </div>
    );
  }
  return (
    <div className={styles.card} role="status" aria-live="polite" aria-busy="true">
      <span className={styles.muted}>{tx(loadingKey)}</span>
      <div className={styles.skeleton} />
      <div className={`${styles.skeleton} ${styles.skeletonBlock}`} />
    </div>
  );
}

export function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className={styles.kpi}>
      <span className={styles.kpiLabel}>{label}</span>
      <span className={styles.kpiValue}>{value}</span>
      {sub ? <span className={styles.kpiSub}>{sub}</span> : null}
    </div>
  );
}

export function Tabs<T extends string>({ tabs, active, onChange, label }: { tabs: ReadonlyArray<{ id: T; label: string; icon: ReactNode; badge?: string }>; active: T; onChange: (id: T) => void; label: string }) {
  return (
    <OverflowTabs aria-label={label}>
      {tabs.map((tab) => (
        <button key={tab.id} type="button" role="tab" aria-selected={active === tab.id} title={tab.label} onClick={() => onChange(tab.id)}>
          {tab.icon}<span className={overflowTabLabelClass}>{tab.label}</span>{tab.badge ? <span>{tab.badge}</span> : null}
        </button>
      ))}
    </OverflowTabs>
  );
}

/** Previous / current / next period buttons around a label. */
export function PeriodNav({ label, prevLabel, nextLabel, currentLabel, onPrev, onNext, onCurrent, nextDisabled, currentDisabled }: {
  label: string; prevLabel: string; nextLabel: string; currentLabel: string;
  onPrev: () => void; onNext: () => void; onCurrent: () => void; nextDisabled?: boolean; currentDisabled?: boolean;
}) {
  return (
    <div className={styles.weekNav}>
      <button type="button" className={styles.iconBtn} onClick={onPrev} aria-label={prevLabel} title={prevLabel}><ChevronLeft size={18} aria-hidden="true" className={styles.navIcon} /></button>
      <span className={styles.weekLabel} aria-live="polite">{label}</span>
      <button type="button" className={styles.iconBtn} onClick={onNext} aria-label={nextLabel} title={nextLabel} disabled={nextDisabled}><ChevronRight size={18} aria-hidden="true" className={styles.navIcon} /></button>
      <button type="button" className={`${styles.btnSecondary} ${styles.small}`} onClick={onCurrent} disabled={currentDisabled}>{currentLabel}</button>
    </div>
  );
}
