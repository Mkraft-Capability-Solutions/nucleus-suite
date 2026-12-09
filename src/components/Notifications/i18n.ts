"use client";

import { useCallback } from "react";
import { useTranslation } from "@/context/I18nContext";

/** Locale namespace of the notification centre (src/locales/<lang>/interface.json). */
export const NS = "components.Notifications.Drawer";

type Params = Record<string, string | number>;
type RawT = (key: string, fallback?: string, params?: Params) => string;

/** `t(key, fallback, params)` scoped to the notification centre namespace, plus the resolved locale. */
export function useDrawerT(): { t: RawT; locale: string } {
  const { t, locale } = useTranslation() as unknown as { t: RawT; locale?: string };
  const scoped = useCallback<RawT>((key, fallback, params) => t(`${NS}.${key}`, fallback, params), [t]);
  return { t: scoped, locale: locale || "en" };
}

/** English fallback for an approval action key the locale file does not name ("awaitEmployee" → "Await employee"). */
export function humanise(key: string): string {
  const spaced = key.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}
