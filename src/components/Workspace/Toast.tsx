"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { useT } from "@/hooks/useT";
import styles from "./Toast.module.css";

/**
 * Workspace notification toast (the one shared notifier, fed by `showToast` in HRMSContext).
 * Intent colours come from status tokens; auto-dismiss pauses on hover/focus; errors stay longer.
 */
export type ToastType = "success" | "warning" | "error" | "info";
export type ToastAction = { label: string; onClick: () => void };
type ToastProps = {
  id: string | number;
  type?: string;
  title?: string;
  message?: string;
  createdAt?: number;
  action?: ToastAction;
  duration?: number;
  onClose: (id: string | number) => void;
};

const NS = "components.Workspace.Toast";
/** Display time per intent (ms): errors and warnings need longer to read. */
export const TOAST_DURATION_MS: Record<ToastType, number> = { success: 4500, info: 5000, warning: 7000, error: 9000 };
const ICONS: Record<ToastType, typeof Info> = { success: CheckCircle2, warning: AlertTriangle, error: XCircle, info: Info };
/** Callers pass assorted tone names; fold them onto the four intents. */
const ALIASES: Record<string, ToastType> = { success: "success", ok: "success", warning: "warning", warn: "warning", pending: "warning", error: "error", danger: "error", flag: "error", info: "info" };

export function toastIntent(type: string | undefined): ToastType {
  return (type && ALIASES[type]) || "info";
}

export default function Toast({ id, type, title, message, createdAt, action, duration, onClose }: ToastProps) {
  const { t, locale } = useT();
  const kind = toastIntent(type);
  const total = duration ?? TOAST_DURATION_MS[kind];
  const [paused, setPaused] = useState(false);
  const remaining = useRef(total);
  const started = useRef(0);
  const close = useCallback(() => onClose(id), [id, onClose]);

  useEffect(() => {
    if (paused) return undefined;
    started.current = Date.now();
    const timer = setTimeout(close, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started.current));
    };
  }, [paused, close]);

  const [shownAt] = useState(() => createdAt ?? Date.now());
  const Icon = ICONS[kind];
  const heading = title || t(`${NS}.title_${kind}`, kind);
  const time = new Intl.DateTimeFormat(locale, { timeStyle: "short" }).format(shownAt);

  return (
    <div
      role={kind === "error" ? "alert" : "status"}
      aria-atomic="true"
      className={`${styles.toast} ${styles[kind]}`}
      data-paused={paused || undefined}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className={styles.icon} aria-hidden="true"><Icon size={20} /></span>
      <div className={styles.content}>
        <div className={styles.headRow}>
          <span className={styles.title}>{heading}</span>
          <time className={styles.time} dateTime={new Date(shownAt).toISOString()}>{time}</time>
        </div>
        {message && <span className={styles.message}>{message}</span>}
        {action && (
          <button type="button" className={styles.action} onClick={() => { action.onClick(); close(); }}>{action.label}</button>
        )}
      </div>
      <button type="button" className={styles.dismiss} aria-label={t(`${NS}.dismissLabel`, "Dismiss notification")} onClick={close}>
        <X size={16} aria-hidden="true" />
      </button>
      <span className={styles.progress} aria-hidden="true" style={{ "--toast-duration": `${total}ms` } as CSSProperties} />
    </div>
  );
}
