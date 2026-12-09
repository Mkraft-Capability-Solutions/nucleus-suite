"use client";

import { useCallback } from "react";
import { useTranslation } from "@/context/I18nContext";
import styles from "./TimeTracking.module.css";

export type Text = (key: string, params?: Record<string, string | number>) => string;

/** `tx("key")` reads `<namespace>.key` from the locale files (interface.json). */
export function useScreenText(namespace: string): { tx: Text; locale: string } {
  const { t, locale } = useTranslation();
  const tx = useCallback<Text>((key, params) => t(namespace, key, params), [t, namespace]);
  return { tx, locale };
}

/** Hours with the locale's unit ("7.5 hr", "7,5 Std."). */
export function formatHours(locale: string, minutes: number): string {
  return new Intl.NumberFormat(locale || undefined, { style: "unit", unit: "hour", unitDisplay: "short", maximumFractionDigits: 2 }).format(minutes / 60);
}

/** Duration as hours and minutes ("1 hr, 30 min") from whole minutes. */
export function formatDuration(locale: string, minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  const unit = (value: number, kind: "hour" | "minute") => new Intl.NumberFormat(locale || undefined, { style: "unit", unit: kind, unitDisplay: "short" }).format(value);
  if (hours === 0) return unit(rest, "minute");
  return rest === 0 ? unit(hours, "hour") : new Intl.ListFormat(locale || undefined, { style: "narrow", type: "unit" }).format([unit(hours, "hour"), unit(rest, "minute")]);
}

export function formatKm(locale: string, km: number): string {
  return new Intl.NumberFormat(locale || undefined, { style: "unit", unit: "kilometer", unitDisplay: "short", maximumFractionDigits: 1 }).format(km);
}

export function formatMeters(locale: string, meters: number): string {
  return new Intl.NumberFormat(locale || undefined, { style: "unit", unit: "meter", unitDisplay: "short", maximumFractionDigits: 0 }).format(meters);
}

export function formatCoordinate(locale: string, value: number): string {
  return new Intl.NumberFormat(locale || undefined, { minimumFractionDigits: 5, maximumFractionDigits: 5 }).format(value);
}

export function formatDate(locale: string, iso: string, style: "medium" | "long" = "medium"): string {
  const date = new Date(`${iso}T00:00:00`);
  return Number.isNaN(date.getTime()) ? iso : new Intl.DateTimeFormat(locale || undefined, { dateStyle: style }).format(date);
}

export function formatWeekday(locale: string, iso: string): { weekday: string; day: string } {
  const date = new Date(`${iso}T00:00:00`);
  return {
    weekday: new Intl.DateTimeFormat(locale || undefined, { weekday: "short" }).format(date),
    day: new Intl.DateTimeFormat(locale || undefined, { day: "numeric", month: "short" }).format(date),
  };
}

export function formatTime(locale: string, iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : new Intl.DateTimeFormat(locale || undefined, { timeStyle: "short" }).format(date);
}

/** Local calendar date of the browser as YYYY-MM-DD (week navigation only; the server decides the visit day). */
export function browserToday(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export type Tone = "ok" | "pending" | "flag" | "info" | "neutral";
const TONE_CLASS: Record<Tone, string | undefined> = {
  ok: styles.toneOk, pending: styles.tonePending, flag: styles.toneFlag, info: styles.toneInfo, neutral: styles.toneNeutral,
};

export function badgeClass(tone: Tone): string {
  return `${styles.badge} ${TONE_CLASS[tone] ?? ""}`;
}
