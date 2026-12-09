"use client";

import { useCallback } from "react";
import { useTranslation } from "@/context/I18nContext";

export const DEMO_DATA_NS = "components.Platform.DemoData";

export type DemoT = (key: string, params?: Record<string, string | number>) => string;

/** Translator bound to the demo-data namespace, plus the active locale for Intl formatting. */
export function useDemoT(): { k: DemoT; locale: string } {
  const { t, locale } = useTranslation();
  const k = useCallback<DemoT>((key, params) => t(DEMO_DATA_NS, key, params ?? {}), [t]);
  return { k, locale };
}
