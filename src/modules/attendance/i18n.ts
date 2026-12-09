"use client";

import { useCallback } from "react";
import { useTranslation } from "@/context/I18nContext";

/** Locale namespaces of the attendance module live under `modules.Attendance.<Part>` in interface.json. */
export const ATTENDANCE_NS = "modules.Attendance";
export type Params = Record<string, string | number>;

/**
 * Translator bound to one part of the module (`t`) and to the shared words (`tc`, namespace Common).
 * Also returns the active locale for Intl formatting.
 */
export function useAtt(part: string) {
  const { t: translate, locale } = useTranslation();
  const t = useCallback((key: string, params?: Params) => translate(`${ATTENDANCE_NS}.${part}`, key, params) as string, [translate, part]);
  const tc = useCallback((key: string, params?: Params) => translate(`${ATTENDANCE_NS}.Common`, key, params) as string, [translate]);
  return { t, tc, locale };
}
