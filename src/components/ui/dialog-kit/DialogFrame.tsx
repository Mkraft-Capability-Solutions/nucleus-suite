"use client";

import { Check, CircleAlert, CircleCheck, Info, LoaderCircle, TriangleAlert, X, type LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, FormEventHandler, ReactNode } from "react";
import styles from "./DialogKit.module.css";

/**
 * Dialog kit — the one design language for every popup (owner directive: no plain forms in a box).
 *
 * Pick the archetype first; the archetype fixes the container and its size, so popups of one kind always open at
 * the same size (see `KitDialog` in KitDialog.tsx):
 *   - "form"    create / edit / apply / request: fixed-size card (lg width × form height); form on the start side,
 *               a live summary on the end side (what will happen, checks, impact). Phones: full screen.
 *   - "wizard"  multi-step, imports, builders: 90% × 90% with a WizardRail band and a review step.
 *   - "review"  approve / reject / details next to the list it came from: right side panel, full height.
 *   - "confirm" destructive or irreversible confirmation: small card, danger tone, consequences listed.
 *   - "viewer"  read-only documents, policies, previews: 90% × 90%.
 *
 * Anatomy: DialogFrame (header: tone tile, title, subtitle, context chip, close → optional progress band → body →
 * footer: a sentence saying what the primary action will do, then the actions). DialogBody splits into the main
 * column and a sticky `aside` summary; `after` content drops below the summary on narrow screens.
 * Everything is content-agnostic: every label arrives translated through props.
 */

export type DialogTone = "signal" | "ok" | "warn" | "danger" | "info" | "neutral";
export type DialogHue = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;
export type FootTone = "idle" | "loading" | "ready" | "warn" | "block" | "failed";
export type FootStatusValue = { tone: FootTone; text: ReactNode; icon?: LucideIcon };

export function cx(...names: Array<string | false | null | undefined>): string {
  return names.filter(Boolean).join(" ");
}

/** data-* attributes that colour a `.toned` part: a module hue wins over a status tone. */
export function toneAttrs(tone: DialogTone | undefined, hue: DialogHue | undefined): { "data-tone"?: DialogTone; "data-hue"?: DialogHue } {
  if (hue) return { "data-hue": hue };
  return tone && tone !== "signal" ? { "data-tone": tone } : {};
}

type FrameCommon = {
  titleId: string;
  title: ReactNode;
  subtitle?: ReactNode;
  icon: LucideIcon;
  tone?: DialogTone;
  hue?: DialogHue;
  /** Context on the header's end side: a PersonChip, a status Pill, a record reference. */
  headerExtra?: ReactNode;
  /** A band under the header, e.g. a WizardRail. */
  progress?: ReactNode;
  onClose: () => void;
  closeLabel: string;
  closeDisabled?: boolean;
  /** Footer sentence: what the primary action will do, or why it cannot run yet. */
  status?: FootStatusValue | null;
  /** Footer buttons (DialogButton). */
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
};

export type DialogFrameProps = FrameCommon & (
  | { as?: "form"; onSubmit: FormEventHandler<HTMLFormElement> }
  | { as: "div"; onSubmit?: undefined }
);

export function DialogFrame(props: DialogFrameProps) {
  const { titleId, title, subtitle, icon: Icon, tone, hue, headerExtra, progress, onClose, closeLabel, closeDisabled, status, actions, className, children } = props;
  const content = (
    <>
      <header className={styles.head}>
        <span className={cx(styles.headIcon, styles.toned)} {...toneAttrs(tone, hue)} aria-hidden="true"><Icon size={22} /></span>
        <div className={styles.headText}>
          <h2 id={titleId} className={styles.headTitle}>{title}</h2>
          {subtitle ? <p className={styles.headSubtitle}>{subtitle}</p> : null}
        </div>
        {headerExtra ? <div className={styles.headExtra}>{headerExtra}</div> : null}
        <button type="button" className={styles.close} onClick={onClose} disabled={closeDisabled} aria-label={closeLabel}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      {progress ? <div className={styles.progress}>{progress}</div> : null}
      {children}
      {status || actions ? (
        <footer className={styles.foot}>
          {status ? <FootStatus tone={status.tone} text={status.text} icon={status.icon} /> : null}
          {actions ? <div className={styles.footActions}>{actions}</div> : null}
        </footer>
      ) : null}
    </>
  );
  if (props.as === "div") return <div className={cx(styles.shell, className)}>{content}</div>;
  return <form className={cx(styles.shell, className)} onSubmit={props.onSubmit} noValidate>{content}</form>;
}

export function DialogBody({ children, aside, asideLabel, asideWidth = "md", after }: {
  children: ReactNode;
  /** The live summary column (sticky on wide screens, stacked under `children` on narrow ones). */
  aside?: ReactNode;
  asideLabel?: string;
  asideWidth?: "sm" | "md" | "lg";
  /** Main-column content that goes below the summary on narrow screens (e.g. notes after the key choices). */
  after?: ReactNode;
}) {
  const split = Boolean(aside);
  return (
    <div className={styles.body} data-split={split || undefined} data-aside={split ? asideWidth : undefined} data-after={split && after ? true : undefined}>
      <div className={styles.main}>{children}{!split && after ? after : null}</div>
      {split ? (
        <aside className={styles.side} aria-label={asideLabel}>
          <div className={styles.sideInner}>{aside}</div>
        </aside>
      ) : null}
      {split && after ? <div className={styles.after}>{after}</div> : null}
    </div>
  );
}

export function DialogSection({ id, step, done, icon: Icon, tone, hue, title, description, action, grow, children }: {
  id: string;
  /** Numbered step (turns into a tick when `done`); or give an `icon` for unnumbered sections. */
  step?: number;
  done?: boolean;
  icon?: LucideIcon;
  tone?: DialogTone;
  hue?: DialogHue;
  title: ReactNode;
  description?: ReactNode;
  /** A control on the heading row's end side, e.g. "Add line". */
  action?: ReactNode;
  /** Take the leftover height (pairs with a growing textarea). */
  grow?: boolean;
  children: ReactNode;
}) {
  return (
    <section className={styles.section} aria-labelledby={id} data-grow={grow || undefined}>
      <div className={styles.sectionTop}>
        <h3 id={id} className={styles.sectionHead}>
          {step !== undefined ? (
            <span className={styles.step} data-done={Boolean(done)} aria-hidden="true">{done ? <Check size={13} strokeWidth={3} /> : step}</span>
          ) : Icon ? (
            <span className={cx(styles.sectionIcon, styles.toned)} {...toneAttrs(tone, hue)} aria-hidden="true"><Icon size={14} /></span>
          ) : null}
          {title}
        </h3>
        {action}
      </div>
      {description ? <p className={styles.sectionHint}>{description}</p> : null}
      {children}
    </section>
  );
}

/** Responsive field grid: collapses to fewer columns in narrow dialogs (container query, not viewport). */
export function DialogGrid({ columns = 2, children }: { columns?: 1 | 2 | 3 | 4; children: ReactNode }) {
  return <div className={styles.grid} data-cols={columns}>{children}</div>;
}

/** A grid cell spanning the whole row (long text, tables, file lists). */
export function GridFull({ children }: { children: ReactNode }) {
  return <div className={styles.gridFull}>{children}</div>;
}

/** "(optional)" marker for field labels. */
export function OptionalMark({ children }: { children: ReactNode }) {
  return <span className={styles.optional}>{children}</span>;
}

export function Hint({ id, children }: { id?: string; children: ReactNode }) {
  return <p id={id} className={styles.hint}>{children}</p>;
}

const FOOT_ICON: Record<FootTone, LucideIcon> = {
  idle: Info,
  loading: LoaderCircle,
  ready: CircleCheck,
  warn: TriangleAlert,
  block: CircleAlert,
  failed: CircleAlert,
};

export function FootStatus({ tone, text, icon }: FootStatusValue) {
  const Icon = icon ?? FOOT_ICON[tone];
  return (
    <p className={styles.footStatus} data-tone={tone} role={tone === "failed" ? "alert" : "status"}>
      <Icon size={18} aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}

type DialogButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost";
  /** Colour of a primary button (global intent styles): success for submit/approve, danger for destructive. */
  intent?: "primary" | "success" | "danger" | "warning";
  busy?: boolean;
  icon?: LucideIcon;
};

export function DialogButton({ variant = "secondary", intent = "primary", busy = false, icon: Icon, className, type = "button", children, disabled, ...rest }: DialogButtonProps) {
  const variantClass = variant === "primary" ? styles.primary : variant === "ghost" ? styles.ghost : styles.secondary;
  return (
    <button {...rest} type={type} disabled={disabled || busy} aria-busy={busy || undefined} className={cx(variantClass, className)} data-intent={variant === "primary" ? intent : undefined}>
      {busy ? <LoaderCircle size={16} className={styles.spin} aria-hidden="true" /> : Icon ? <Icon size={16} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}
