"use client";

import { useCallback } from "react";
import { useTranslation } from "@/context/I18nContext";
import { userErrorMessage } from "@/lib/errors/user-message";

export const PLATFORM_CONTROL_NS = "components.Platform.Control";

/** Translator bound to the platform control-plane namespace, plus the active locale for Intl formatting. */
export function usePlatformT() {
  const { t, locale } = useTranslation();
  const k = useCallback((key: string, params: Record<string, string | number> = {}) => t(PLATFORM_CONTROL_NS, key, params), [t]);
  return { k, locale };
}

type Envelope<T> = { data?: T; error?: { message?: string }; detail?: string } | null;

/**
 * JSON call to a platform API; `error` is a localized message (or "" when unreachable, so the caller shows its own
 * copy) and `status` the HTTP status (0 when unreachable), so a caller can hide a panel its role may not use (403).
 */
export async function platformCall<T, M = unknown>(url: string, init: RequestInit = {}): Promise<{ data?: T; meta?: M; error?: string; status: number }> {
  try {
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init.headers ?? {}) } });
    const body = (await response.json().catch(() => null)) as (Envelope<T> & { meta?: M }) | null;
    if (!response.ok) return { error: userErrorMessage({ status: response.status }), status: response.status };
    return { data: body?.data, meta: body?.meta, status: response.status };
  } catch {
    return { error: userErrorMessage(new TypeError("network")), status: 0 };
  }
}
