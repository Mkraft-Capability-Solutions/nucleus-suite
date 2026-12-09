"use client";

import type { ReactNode } from "react";
import OverflowTabs, { overflowTabLabelClass } from "@/components/Common/OverflowTabs";
import type { ApprovalTrail } from "@/lib/travel-expense/views";
import { formatDate } from "./payroll-client";
import { usePayrollT } from "./PayrollParts";
import { actingAsLabel, deskActionIntent, deskActionLabel, deskStatusLabel, deskStatusTone, TE } from "./travel-expense-labels";
import styles from "../PayrollView.module.css";
import desk from "./TravelExpense.module.css";

/** Shared building blocks of the travel desk and the expense-claims screens. */

export type Notify = (title: string, message: string, tone: "success" | "error" | "info") => void;

export function DeskStatusBadge({ status }: { status: string }) {
  const { t } = usePayrollT();
  const tone = deskStatusTone(status);
  const toneClass = tone === "ok" ? styles.badgeSuccess : tone === "pending" ? styles.badgeWarning : tone === "danger" ? styles.badgeDanger : styles.badgeInfo;
  return <span className={`${styles.badge} ${toneClass}`}>{deskStatusLabel(t, status)}</span>;
}

/** The approval chain as two steps: who decided, when and as what. */
export function ChainCell({ approvals, status }: { approvals: ApprovalTrail; status: string }) {
  const { t, locale } = usePayrollT();
  const step = (label: string, stamp: ApprovalTrail["manager"], waiting: boolean) => (
    <li className={stamp ? desk.stepDone : waiting ? desk.stepCurrent : desk.stepTodo}>
      <span className={desk.stepLabel}>{label}</span>
      <span className={styles.micro} title={stamp ? actingAsLabel(t, stamp.actingAs) : undefined}>
        {stamp
          ? t(`${TE}.text_stamp`, "{name} · {date}", { name: stamp.byName ?? t(`${TE}.text_approver_unnamed`, "Approver"), date: formatDate(stamp.at, locale) ?? "" })
          : waiting ? t(`${TE}.text_waiting`, "Waiting") : t(`${TE}.text_not_reached`, "Not reached")}
      </span>
    </li>
  );
  return (
    <ol className={desk.chain} aria-label={t(`${TE}.text_chain_label`, "Approval chain")}>
      {step(t(`${TE}.text_step_manager`, "Manager"), approvals.manager, status === "submitted")}
      {step(t(`${TE}.text_step_finance`, "Finance"), approvals.finance, status === "manager_approved")}
    </ol>
  );
}

export type DeskViewKey = "mine" | "approvals" | "finance";

export function DeskViewTabs({ views, active, onChange, label }: { views: Array<{ key: DeskViewKey; label: string; icon: ReactNode }>; active: DeskViewKey; onChange: (view: DeskViewKey) => void; label: string }) {
  return (
    <OverflowTabs aria-label={label}>
      {views.map((view) => (
        <button key={view.key} type="button" role="tab" aria-selected={active === view.key} title={view.label} onClick={() => onChange(view.key)}>
          {view.icon}<span className={overflowTabLabelClass}>{view.label}</span>
        </button>
      ))}
    </OverflowTabs>
  );
}

/** What a transition dialog needs to know about the record it acts on. */
export type ActionTarget = {
  kind: "travel" | "claim"; id: string; version: number; currency: string; title: string;
  /** Claims: the claimed total (the ceiling for the passed amount). */
  totalMinor?: number;
  /** Trips: what settling would compute now. */
  settlement?: { advancePaidMinor: number; passedMinor: number };
};

export { DeskActionDialog } from "./DeskActionDialog";

/** Action buttons for one row; `edit` is offered with `submit` because both belong to the requester's draft. */
export function RowActions({ actions, onAction, disabled }: { actions: readonly string[]; onAction: (action: string) => void; disabled: boolean }) {
  const { t } = usePayrollT();
  if (actions.length === 0) return <span className={styles.micro}>{t(`${TE}.text_no_action`, "No action for you")}</span>;
  return (
    <div className={desk.rowActions}>
      {actions.map((action) => (
        <button data-intent={deskActionIntent(action)} key={action} type="button" className={`${["reject", "cancel"].includes(action) ? styles.btnSecondary : action === "edit" ? styles.btnSecondary : styles.btnPrimary} ${styles.btnSmall}`} disabled={disabled} onClick={() => onAction(action)}>
          {deskActionLabel(t, action)}
        </button>
      ))}
    </div>
  );
}
