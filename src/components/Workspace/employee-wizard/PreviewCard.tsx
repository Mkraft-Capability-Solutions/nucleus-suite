"use client";

import type { CSSProperties } from "react";
import { Briefcase, CalendarDays, MapPin, Building, Mail, Phone, Banknote } from "lucide-react";
import ProgressRing from "./ProgressRing";
import styles from "../EmployeeCreationWizard.module.css";

export type PreviewFact = { id: string; label: string; value: string };

const FACT_ICON = { designation: Briefcase, department: Building, location: MapPin, joining: CalendarDays, email: Mail, mobile: Phone, ctc: Banknote } as const;
const HUE_COUNT = 8;

function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  return words.length === 0 ? "" : `${words[0]![0] ?? ""}${words.length > 1 ? words[words.length - 1]![0] ?? "" : ""}`.toUpperCase();
}

function hueFor(name: string): number {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) % 997;
  return (hash % HUE_COUNT) + 1;
}

/**
 * Live preview of the employee being created: avatar initials, name, role and placement facts, and
 * the overall completion ring. Updates on every keystroke; empty facts show a muted placeholder.
 */
export default function PreviewCard({ name, placeholderName, subtitle, facts, pct, pctLabel, title, emptyValue }: {
  name: string;
  placeholderName: string;
  subtitle: string;
  facts: readonly PreviewFact[];
  pct: number;
  pctLabel: string;
  title: string;
  emptyValue: string;
}) {
  const hue = hueFor(name || placeholderName);
  return (
    <aside className={styles.preview} aria-label={title}>
      <div className={styles.previewTop}>
        <span className={styles.avatar} style={{ "--hue": `var(--hue-${hue})`, "--hue-wash": `var(--hue-${hue}-wash)` } as CSSProperties} aria-hidden="true">{initials(name) || "?"}</span>
        <div className={styles.previewWho}>
          <span className={styles.previewKicker}>{title}</span>
          <strong className={`${styles.previewName} ${name ? "" : styles.previewMuted}`} title={name || placeholderName}>{name || placeholderName}</strong>
          <span className={styles.previewSub} title={subtitle}>{subtitle}</span>
        </div>
        <ProgressRing pct={pct} label={pctLabel} size="sm" />
      </div>
      <dl className={styles.previewFacts}>
        {facts.map((fact) => {
          const Icon = FACT_ICON[fact.id as keyof typeof FACT_ICON] ?? Briefcase;
          return (
            <div key={fact.id} className={styles.previewFact}>
              <dt><Icon size={14} aria-hidden="true" /><span>{fact.label}</span></dt>
              <dd className={fact.value ? "" : styles.previewMuted} title={fact.value || emptyValue}>{fact.value || emptyValue}</dd>
            </div>
          );
        })}
      </dl>
    </aside>
  );
}
