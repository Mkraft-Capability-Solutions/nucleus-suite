"use client";

import { ArrowRight, Building2, PlaneTakeoff, Repeat2, TrendingUp, UserPlus, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { CheckList, Eyebrow, FactList, Pill, SummaryHeadline, type CheckItem, type DialogHue, type Fact } from "@/components/ui/dialog-kit";
import type { EmploymentMovementType } from "@/lib/employment-movements";
import styles from "./TransferPromote.module.css";

/** Card look of each movement type (icon + module hue); labels come from the locale files. */
export const MOVEMENT_LOOK: Record<EmploymentMovementType, { icon: LucideIcon; hue: DialogHue }> = {
  HIRE: { icon: UserPlus, hue: 3 },
  INTER_COMPANY_TRANSFER: { icon: Building2, hue: 1 },
  PROMOTION: { icon: TrendingUp, hue: 2 },
  ROLE_CHANGE: { icon: Repeat2, hue: 5 },
  CORPORATE_DEPUTATION: { icon: PlaneTakeoff, hue: 6 },
};

/** English fallbacks of the card descriptions; the UI passes them to t(key, fallback). */
export const MOVEMENT_HINTS: Record<EmploymentMovementType, string> = {
  HIRE: "Record the first position in the group.",
  INTER_COMPANY_TRANSFER: "Move to another company in the group.",
  PROMOTION: "A new, higher designation.",
  ROLE_CHANGE: "A new designation or department.",
  CORPORATE_DEPUTATION: "A temporary assignment to another group company.",
};

export type Change = { id: string; label: string; from: string | null; to: string | null };

/** "Before → after" for one attribute; unchanged values are shown muted. */
function changeValue(change: Change, none: string, same: string): ReactNode {
  const from = change.from || none;
  const to = change.to || none;
  if (from === to) return <span className={styles.same} title={same}>{from}</span>;
  return (
    <span className={styles.change}>
      <span className={styles.from}>{from}</span>
      <ArrowRight size={14} aria-hidden="true" className={styles.arrow} />
      <span className={styles.to}>{to}</span>
    </span>
  );
}

/** The live summary: the movement, when it takes effect, current → new for each attribute, and the open checks. */
export function MovementSummary({ eyebrow, typeLabel, whenText, scheduled, scheduledLabel, appliedLabel, changesHeading, changes, none, unchanged, checksHeading, checks, okText }: {
  eyebrow: string;
  typeLabel: string;
  whenText: string;
  scheduled: boolean;
  scheduledLabel: string;
  appliedLabel: string;
  changesHeading: string;
  changes: ReadonlyArray<Change>;
  none: string;
  unchanged: string;
  checksHeading: string;
  checks: ReadonlyArray<CheckItem>;
  okText: string;
}) {
  const facts: Fact[] = changes.map((change) => ({
    id: change.id,
    label: change.label,
    value: changeValue(change, none, unchanged),
    tone: (change.from || none) === (change.to || none) ? "muted" : "ok",
  }));
  return (
    <>
      <SummaryHeadline eyebrow={eyebrow} value={typeLabel} pill={<Pill tone={scheduled ? "info" : "ok"}>{scheduled ? scheduledLabel : appliedLabel}</Pill>} caption={whenText} />
      <div className={styles.block}>
        <Eyebrow>{changesHeading}</Eyebrow>
        <FactList items={facts} label={changesHeading} />
      </div>
      <div className={styles.block}>
        <Eyebrow>{checksHeading}</Eyebrow>
        <CheckList label={checksHeading} items={checks.length > 0 ? checks : [{ id: "ok", severity: "ok", text: okText }]} />
      </div>
    </>
  );
}
