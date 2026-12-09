"use client";

import { useCallback, useEffect, useState } from "react";
import { useApiRefresh } from "@/lib/http/use-api-refresh";

/**
 * Loads one cockpit aggregation from GET /api/v1/cockpits/{id}. The server enforces who may open it (403) and
 * scopes every figure to the caller's tenant; this hook only exposes loading / ready / error and a reload.
 */
export type CockpitState<T> =
  | { status: "loading" }
  | { status: "ready"; data: T; completeness: "complete" | "partial"; generatedAt: string | null }
  | { status: "error"; message: string; forbidden: boolean };

type Envelope<T> = { data?: T; meta?: { completeness?: "complete" | "partial"; generatedAt?: string }; error?: { message?: string } };

/** `enabled: false` (the member may not open this cockpit) shows the forbidden state without calling the endpoint. */
export function useCockpit<T>(cockpitId: string, options: { enabled?: boolean } = {}): { state: CockpitState<T>; reload: () => void } {
  const enabled = options.enabled !== false;
  const [fetched, setState] = useState<CockpitState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const state: CockpitState<T> = enabled ? fetched : { status: "error", message: "", forbidden: true };

  useEffect(() => {
    if (!enabled) return undefined;
    const controller = new AbortController();
    fetch(`/api/v1/cockpits/${encodeURIComponent(cockpitId)}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as Envelope<T> | null;
        if (!response.ok || !payload?.data) {
          setState({ status: "error", message: payload?.error?.message ?? "", forbidden: response.status === 403 });
          return;
        }
        setState({ status: "ready", data: payload.data, completeness: payload.meta?.completeness ?? "complete", generatedAt: payload.meta?.generatedAt ?? null });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error", message: "", forbidden: false });
      });
    return () => controller.abort();
  }, [cockpitId, attempt, enabled]);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  // Background refresh with new data: re-read silently (the current figures stay until the new ones arrive).
  useApiRefresh(`/api/v1/cockpits/${encodeURIComponent(cockpitId)}`, () => { if (enabled) setAttempt((n) => n + 1); });

  return { state, reload };
}
