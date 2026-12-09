"use client";

import { useCallback, useEffect, useState } from "react";
import { useApiRefresh } from "@/lib/http/use-api-refresh";
import { errorMessage, getData, sendJson, type Translate } from "../../workspaceHttp";
import type { Loadable } from "../types";
import { IM_NS, type InternalJobBoard } from "./types";

export const BOARD_URL = "/api/v1/internal-jobs";

/** Loads the internal job board; `reload` refetches after a write. */
export function useInternalJobs(t: Translate) {
  const [state, setState] = useState<Loadable<InternalJobBoard>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const failed = t(`${IM_NS}.load_failed`, "Internal jobs could not be loaded.");
    getData<InternalJobBoard>(BOARD_URL, failed, controller.signal)
      .then((data) => setState({ status: "ready", data }))
      .catch((error: unknown) => {
        if (!controller.signal.aborted) setState({ status: "error", message: errorMessage(error, failed) });
      });
    return () => controller.abort();
  }, [t, attempt]);

  const reload = useCallback(() => setAttempt((value) => value + 1), []);
  useApiRefresh(BOARD_URL, reload);
  return { state, reload };
}

/** POST helper bound to one Idempotency-Key per logical submit (the caller owns the key). */
export function postJson<T>(url: string, body: unknown, key: string, fallback: string): Promise<T> {
  return sendJson<T>(url, { method: "POST", body, idempotencyKey: key }, fallback);
}
