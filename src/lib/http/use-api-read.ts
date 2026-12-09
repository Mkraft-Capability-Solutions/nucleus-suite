"use client";

import { useCallback, useEffect, useState } from "react";
import { useApiRefresh } from "@/lib/http/use-api-refresh";

/**
 * Minimal typed read hook for a same-origin GET /api/... envelope ({ data } or { items }).
 * Exposes loading / ready / error and a reload; the server owns authorization and tenant scope.
 */
export type ApiReadState<T> =
  | { status: "loading" }
  | { status: "ready"; data: T }
  | { status: "error"; forbidden: boolean };

type Envelope<T> = { data?: T; items?: T };

export function useApiRead<T>(path: string | null): { state: ApiReadState<T>; reload: () => void } {
  const [state, setState] = useState<ApiReadState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    fetch(path, { signal: controller.signal, cache: "no-store", credentials: "same-origin" })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as Envelope<T> | null;
        const data = payload?.data ?? payload?.items;
        if (!response.ok || data === undefined) {
          setState({ status: "error", forbidden: response.status === 403 });
          return;
        }
        setState({ status: "ready", data });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: "error", forbidden: false });
      });
    return () => controller.abort();
  }, [path, attempt]);

  const reload = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  useApiRefresh(path, () => setAttempt((n) => n + 1));

  return { state, reload };
}
