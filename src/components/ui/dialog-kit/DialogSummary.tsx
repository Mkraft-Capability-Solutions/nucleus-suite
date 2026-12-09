"use client";

import { CircleAlert, CircleCheck, CircleX, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { cx, toneAttrs, type DialogHue, type DialogTone } from "./DialogFrame";
import styles from "./DialogKit.module.css";

/**
 * Read-only parts for the summary column and review panels. Values are real data or computed from what the user
 * entered — never placeholders. Numbers and dates arrive already formatted with Intl for the user's locale.
 */

/** Eyebrow, a big figure with its unit, an optional pill and a caption line. */
export function SummaryHeadline({ eyebrow, value, unit, pill, caption }: {
  eyebrow: ReactNode;
  value: ReactNode;
  unit?: ReactNode;
  pill?: ReactNode;
  caption?: ReactNode;
}) {
  return (
    <div className={styles.headline}>
      <p className={styles.eyebrow}>{eyebrow}</p>
      <div className={styles.bigRow}>
        <span className={styles.bigNumber}>{value}</span>
        {unit ? <span className={styles.bigUnit}>{unit}</span> : null}
        {pill}
      </div>
      {caption ? <p className={styles.caption}>{caption}</p> : null}
    </div>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className={styles.eyebrow}>{children}</p>;
}

export function Pill({ children, icon: Icon, tone, hue, title }: { children: ReactNode; icon?: LucideIcon; tone?: DialogTone; hue?: DialogHue; title?: string }) {
  return (
    <span className={cx(styles.pill, styles.toned)} {...toneAttrs(tone, hue)} title={title}>
      {Icon ? <Icon size={14} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

export type Fact = { id: string; label: ReactNode; value: ReactNode; tone?: "ok" | "warn" | "danger" | "muted" };

const FACT_TONE: Record<NonNullable<Fact["tone"]>, DialogTone | undefined> = { ok: "ok", warn: "warn", danger: "danger", muted: undefined };

/** Label → value rows (a definition list). */
export function FactList({ items, label }: { items: ReadonlyArray<Fact>; label?: string }) {
  return (
    <dl className={styles.facts} aria-label={label}>
      {items.map((item) => (
        <div key={item.id} className={cx(styles.fact, styles.toned)} data-tone={item.tone === "muted" ? "muted" : item.tone ? FACT_TONE[item.tone] : undefined}>
          <dt className={styles.factLabel}>{item.label}</dt>
          <dd className={styles.factValue}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export type CheckSeverity = "block" | "warn" | "info" | "ok";
export type CheckItem = { id: string; severity: CheckSeverity; text: ReactNode };

const CHECK_ICON: Record<CheckSeverity, LucideIcon> = { block: CircleX, warn: TriangleAlert, info: Info, ok: CircleCheck };
const CHECK_TONE: Record<CheckSeverity, DialogTone> = { block: "danger", warn: "warn", info: "info", ok: "ok" };

/** Policy and validation checks, most severe first. */
export function CheckList({ items, label }: { items: ReadonlyArray<CheckItem>; label?: string }) {
  return (
    <ul className={styles.checks} aria-label={label}>
      {items.map((item) => {
        const Icon = CHECK_ICON[item.severity];
        return (
          <li key={item.id} className={cx(styles.check, styles.toned)} data-tone={CHECK_TONE[item.severity]} data-severity={item.severity}>
            <Icon size={16} aria-hidden="true" />
            <span>{item.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** A 0–1 fill bar with an accessible name and value text. */
export function Meter({ value, label, valueText, tone, hue }: { value: number; label: string; valueText?: string; tone?: DialogTone; hue?: DialogHue }) {
  const fill = Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
  return (
    <div className={cx(styles.meter, styles.toned)} {...toneAttrs(tone, hue)} role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={Math.round(fill * 100)} aria-valuetext={valueText}>
      <span className={styles.meterFill} style={{ "--fill": fill } as CSSProperties} />
    </div>
  );
}

export type Tile = { id: string; label: ReactNode; value: ReactNode; note?: ReactNode; icon?: LucideIcon; tone?: DialogTone; hue?: DialogHue };

/** Two to four small figures side by side (totals, counts, dates). */
export function StatTiles({ items }: { items: ReadonlyArray<Tile> }) {
  return (
    <div className={styles.tiles}>
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <div key={item.id} className={cx(styles.tile, styles.toned)} {...toneAttrs(item.tone, item.hue)}>
            <span className={styles.tileTop}>
              {Icon ? <Icon size={14} aria-hidden="true" /> : null}
              <span className={styles.tileLabel}>{item.label}</span>
            </span>
            <span className={styles.tileValue}>{item.value}</span>
            {item.note ? <span className={styles.tileNote}>{item.note}</span> : null}
          </div>
        );
      })}
    </div>
  );
}

export type TimelineEntry = { id: string; title: ReactNode; meta?: ReactNode; state: "done" | "current" | "pending" | "rejected"; icon?: LucideIcon };

/** Approval chain or history, oldest first. */
export function Timeline({ items, label }: { items: ReadonlyArray<TimelineEntry>; label: string }) {
  return (
    <ol className={styles.timeline} aria-label={label}>
      {items.map((item) => {
        const Icon = item.icon ?? (item.state === "done" ? CircleCheck : item.state === "rejected" ? CircleX : CircleAlert);
        return (
          <li key={item.id} className={styles.timelineItem} data-state={item.state} aria-current={item.state === "current" ? "step" : undefined}>
            <span className={styles.timelineDot} aria-hidden="true"><Icon size={14} /></span>
            <span className={styles.timelineText}>
              <span className={styles.timelineTitle}>{item.title}</span>
              {item.meta ? <span className={styles.timelineMeta}>{item.meta}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** A tinted note: policy reminders, consequences, tips. */
export function Callout({ tone = "info", hue, icon, title, children }: { tone?: DialogTone; hue?: DialogHue; icon?: LucideIcon; title?: ReactNode; children: ReactNode }) {
  const Icon = icon ?? (tone === "danger" ? CircleX : tone === "warn" ? TriangleAlert : tone === "ok" ? CircleCheck : Info);
  return (
    <div className={cx(styles.callout, styles.toned)} {...toneAttrs(tone, hue)}>
      <Icon size={16} aria-hidden="true" />
      <div className={styles.calloutBody}>
        {title ? <span className={styles.calloutTitle}>{title}</span> : null}
        <span>{children}</span>
      </div>
    </div>
  );
}

/** Empty or not-yet-ready state with a purpose: say what will appear here and how to get it. */
export function EmptyState({ icon: Icon, title, body, tone, hue, action }: { icon: LucideIcon; title: ReactNode; body?: ReactNode; tone?: DialogTone; hue?: DialogHue; action?: ReactNode }) {
  return (
    <div className={cx(styles.empty, styles.toned)} {...toneAttrs(tone, hue)}>
      <span className={styles.emptyArt} aria-hidden="true"><Icon size={26} /></span>
      <p className={styles.emptyTitle}>{title}</p>
      {body ? <p className={styles.emptyBody}>{body}</p> : null}
      {action}
    </div>
  );
}

export function InlineError({ message, action }: { message: ReactNode; action?: ReactNode }) {
  return (
    <div className={styles.inlineError} role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span>{message}</span>
      {action}
    </div>
  );
}

/** Loading placeholders; pass the busy text for screen readers. */
export function SkeletonStack({ shapes, label }: { shapes: ReadonlyArray<"title" | "line" | "block" | "card">; label: string }) {
  return (
    <div className={styles.skeletonStack} role="status" aria-live="polite">
      <span className={styles.srOnly}>{label}</span>
      {shapes.map((shape, index) => <span key={`${shape}-${index}`} className={styles.skeleton} data-shape={shape} aria-hidden="true" />)}
    </div>
  );
}
