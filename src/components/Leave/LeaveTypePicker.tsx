"use client";

import { Baby, Cake, CalendarClock, CalendarDays, Check, Coffee, HandHeart, Info, Thermometer, TreePalm, Wallet, type LucideIcon } from "lucide-react";
import type { CSSProperties } from "react";
import styles from "./LeaveApplication.module.css";
import { type BalanceCard, type LeaveEmployee, type LeaveTypeRule, type Resource, type Translate } from "./leave-client";
import { BALANCE_CHECKED_TYPES, REQUESTABLE_TYPES } from "./leave-validation";

const NS = "components.Leave.LeaveApplicationDialog";

/** Picture for each well-known leave type (visual config); tenant-defined types get the generic calendar. */
const TYPE_ICONS: Readonly<Record<string, LucideIcon>> = {
  EL: TreePalm,
  CL: Coffee,
  SL: Thermometer,
  COFF: CalendarClock,
  BIRTHDAY: Cake,
  ML: Baby,
  PL: HandHeart,
  LOP: Wallet,
};

/** Number of module hue tokens (--hue-1 … --hue-8) a leave type's colour is chosen from. */
const HUE_COUNT = 8;
/** Placeholder cards drawn while the leave types load, sized like one row of real cards. */
const SKELETON_CARDS = 4;

/** A stable hue per leave-type code, so a type keeps its colour on every screen and in every session. */
export function hueOf(code: string): number {
  let hash = 0;
  for (const char of code) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return (hash % HUE_COUNT) + 1;
}

export function LeaveTypeIcon({ code, size }: { code: string; size: number }) {
  const Icon = TYPE_ICONS[code] ?? CalendarDays;
  return <Icon size={size} aria-hidden="true" />;
}

type Props = {
  types: readonly LeaveTypeRule[];
  typesLoading: boolean;
  balances: Resource<BalanceCard[]> | null;
  employee: LeaveEmployee | null;
  value: string;
  onChange: (code: string) => void;
  /** First radio's id, so the form can focus the picker when no type is chosen. */
  firstId: string;
  labelledBy: string;
  error?: string;
  t: Translate;
};

/**
 * Leave types as cards showing what is left of each, so the person picks with the balance in view. Native radio
 * inputs give the group arrow-key navigation and form semantics; types applied for through HR are listed below.
 */
export function LeaveTypePicker({ types, typesLoading, balances, employee, value, onChange, firstId, labelledBy, error, t }: Props) {
  const reasonClosed = (type: LeaveTypeRule): string | null => {
    if (!REQUESTABLE_TYPES.has(type.code)) return t(`${NS}.text_not_requestable`, "apply through HR");
    if (type.code === "BIRTHDAY" && !employee?.hasBirthDate) return t(`${NS}.text_birthday_unavailable`, "date of birth not on record");
    return null;
  };
  const open = types.filter((type) => reasonClosed(type) === null);
  const closed = types.filter((type) => reasonClosed(type) !== null);
  const errorId = `${firstId}-error`;

  const balanceLine = (code: string): string => {
    if (!BALANCE_CHECKED_TYPES.has(code)) return t(`${NS}.text_card_untracked`, "Balance not tracked");
    if (!balances || balances.status === "loading") return t(`${NS}.text_loading`, "Loading…");
    if (balances.status === "error") return t(`${NS}.text_card_unavailable`, "Balance not available");
    const card = balances.data.find((row) => row.leaveType === code);
    if (!card) return t(`${NS}.text_card_none`, "No balance yet");
    return t(`${NS}.text_card_left`, "{available, plural, other {#}} of {allocated, plural, one {# day} other {# days}} left", {
      available: card.available,
      allocated: card.allocated,
    });
  };

  const fillOf = (code: string): number | null => {
    if (!BALANCE_CHECKED_TYPES.has(code) || balances?.status !== "ready") return null;
    const card = balances.data.find((row) => row.leaveType === code);
    if (!card || card.allocated <= 0) return null;
    return Math.min(1, Math.max(0, card.available / card.allocated));
  };

  if (typesLoading) {
    return (
      <div className={styles.typeGrid} aria-busy="true">
        {Array.from({ length: SKELETON_CARDS }, (_, index) => <span key={index} className={`${styles.typeCard} ${styles.skeleton}`} aria-hidden="true" />)}
      </div>
    );
  }

  return (
    <div className={styles.typeBlock}>
      {open.length === 0 ? (
        <p className={styles.emptyNote}>{t(`${NS}.text_no_types`, "No leave types are open for applications. Contact HR.")}</p>
      ) : (
        <div className={styles.typeGrid} role="radiogroup" aria-labelledby={labelledBy} aria-required="true" aria-invalid={Boolean(error)} aria-describedby={error ? errorId : undefined}>
          {open.map((type, index) => {
            const selected = type.code === value;
            const fill = fillOf(type.code);
            const balanceId = `${firstId}-balance-${type.code}`;
            const balanceText = balanceLine(type.code);
            return (
              <label key={type.code} className={`${styles.typeCard} ${styles.hued}`} data-hue={hueOf(type.code)} data-selected={selected}>
                <input
                  id={index === 0 ? firstId : undefined}
                  className={styles.srOnly}
                  type="radio"
                  name="leave-apply-type"
                  value={type.code}
                  checked={selected}
                  onChange={() => onChange(type.code)}
                  aria-describedby={balanceId}
                />
                <span className={styles.typeTop}>
                  <span className={styles.typeIcon}><LeaveTypeIcon code={type.code} size={18} /></span>
                  <span className={styles.typeTick} aria-hidden="true"><Check size={13} strokeWidth={3} /></span>
                </span>
                <span className={styles.typeName}>{type.name}</span>
                <span id={balanceId} className={styles.typeBalance} title={balanceText}>{balanceText}</span>
                <span className={styles.typeMeter} aria-hidden="true">
                  {fill !== null && <span className={styles.typeMeterFill} style={{ "--fill": fill } as CSSProperties} />}
                </span>
              </label>
            );
          })}
        </div>
      )}
      {error && <p id={errorId} className={styles.fieldError} role="alert">{error}</p>}
      {closed.length > 0 && (
        <p className={styles.closedTypes}>
          <Info size={14} aria-hidden="true" />
          <span>{t(`${NS}.text_through_hr`, "Through HR:")}</span>
          {closed.map((type) => {
            const why = reasonClosed(type) ?? "";
            return (
              <span key={type.code} className={styles.closedChip} title={why}>
                <LeaveTypeIcon code={type.code} size={13} />
                {type.name}
                <span className={styles.srOnly}>{` (${why})`}</span>
              </span>
            );
          })}
        </p>
      )}
    </div>
  );
}
