"use client";

import { AlarmClock, FileStack, FileWarning, ShieldQuestion, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cx } from "@/design/redesign/ui";
import type { ExpiryWindow, VaultFilters, VaultStats as Stats } from "./vault-model";
import { useVaultText } from "./vault-i18n";
import styles from "./Documents.module.css";

type Card = { key: string; icon: LucideIcon; hue: string; value: number | null; hint?: string; filter?: Partial<VaultFilters> };

/** Five live figures over the documents the caller can open; a card with a filter applies it when pressed. */
export default function VaultStats({ stats, people, loading, onFilter }: {
  stats: Stats | null; people: number | null; loading: boolean; onFilter: (filter: Partial<VaultFilters>) => void;
}) {
  const { tx, number } = useVaultText();
  const expiry = (value: ExpiryWindow): Partial<VaultFilters> => ({ expiry: value, status: "" });
  const cards: Card[] = [
    { key: "stat_total", icon: FileStack, hue: styles.hue1, value: stats?.total ?? null, filter: { expiry: "", status: "" } },
    { key: "stat_people", icon: Users, hue: styles.hue3, value: stats?.peopleCovered ?? null, hint: people === null ? undefined : tx("stat_people_hint", { count: people }) },
    { key: "stat_expiring", icon: AlarmClock, hue: styles.hue4, value: stats?.expiring30 ?? null, filter: expiry("warning") },
    { key: "stat_expired", icon: FileWarning, hue: styles.hue5, value: stats?.expired ?? null, filter: expiry("expired") },
    { key: "stat_pending", icon: ShieldQuestion, hue: styles.hue2, value: stats?.pending ?? null, filter: { status: "pending", expiry: "" } },
  ];
  return (
    <ul className={styles.stats} aria-label={tx("stats_label")}>
      {cards.map((card) => {
        const Icon = card.icon;
        const body = (
          <>
            <span className={cx(styles.statIcon, card.hue)}><Icon size={18} aria-hidden="true" /></span>
            <span className={styles.statText}>
              <span className={styles.statLabel}>{tx(card.key)}</span>
              {loading || card.value === null ? <span className={styles.statSkeleton} aria-hidden="true" /> : <span className={styles.statValue}>{number(card.value)}</span>}
              {card.hint && <span className={styles.statHint}>{card.hint}</span>}
            </span>
          </>
        );
        return (
          <li key={card.key} className={styles.statItem}>
            {card.filter && !loading ? (
              <button type="button" className={styles.stat} onClick={() => onFilter(card.filter!)} aria-label={tx("stat_filter", { label: tx(card.key), count: card.value ?? 0 })}>{body}</button>
            ) : <div className={styles.stat} aria-busy={loading}>{body}</div>}
          </li>
        );
      })}
    </ul>
  );
}
