"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { OPEN_EMPLOYEE_EVENT, PENDING_EMPLOYEE_KEY, navigationFor, parseOpenRequest, type AlertListResponse, type ComplianceAlert, type EmployeeOpenRequest } from "@/lib/compliance-alerts";
import { userErrorMessage } from "@/lib/errors/user-message";

/**
 * Compliance alerts for the header bell and the critical banner: GET /api/v1/alerts (scope from the
 * session), polled every 60 s, refreshed at once on `nucleus:alerts-changed` (sent after an
 * acknowledgement) and `nucleus:people-changed` (an employee record changed).
 */

export const ALERTS_CHANGED_EVENT = "nucleus:alerts-changed";
const POLL_MS = 60_000;

export type AlertsState = { status: "loading" } | { status: "ready"; data: AlertListResponse } | { status: "error" } | { status: "unavailable" };

export function useComplianceAlerts(query = "status=ACTIVE&pageSize=20") {
  const [state, setState] = useState<AlertsState>({ status: "loading" });
  // A 401/403 is not transient: stop the timer instead of re-asking every interval.
  const stopped = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch(`/api/v1/alerts?${query}`, { signal, cache: "no-store" });
      // Not entitled or not permitted: the feature is simply hidden.
      if (response.status === 403 || response.status === 401) { stopped.current = true; setState({ status: "unavailable" }); return; }
      const payload = (await response.json().catch(() => null)) as { data?: AlertListResponse } | null;
      if (!response.ok || !payload?.data) throw new Error("unavailable");
      setState({ status: "ready", data: payload.data });
    } catch {
      if (!signal?.aborted) setState({ status: "error" });
    }
  }, [query]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    stopped.current = false;
    const timer = window.setInterval(() => { if (!stopped.current) void load(controller.signal); }, POLL_MS);
    const refresh = () => void load(controller.signal);
    window.addEventListener(ALERTS_CHANGED_EVENT, refresh);
    window.addEventListener("nucleus:people-changed", refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      window.removeEventListener(ALERTS_CHANGED_EVENT, refresh);
      window.removeEventListener("nucleus:people-changed", refresh);
    };
  }, [load]);

  return { state, reload: load };
}

export type MutationResult = { ok: boolean; message: string | null; network: boolean };

/** PATCH /api/v1/alerts/:id/acknowledge with the server's error message; on success every alert view refreshes. */
export async function acknowledgeAlertResult(id: string): Promise<MutationResult> {
  try {
    const response = await fetch(`/api/v1/alerts/${encodeURIComponent(id)}/acknowledge`, {
      method: "PATCH",
      headers: { "Idempotency-Key": crypto.randomUUID() },
    });
    if (response.ok) {
      window.dispatchEvent(new CustomEvent(ALERTS_CHANGED_EVENT, { detail: { id } }));
      return { ok: true, message: null, network: false };
    }
    const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    return { ok: false, message: userErrorMessage({ status: response.status }), network: false };
  } catch {
    return { ok: false, message: null, network: true };
  }
}

/** PATCH /api/v1/alerts/:id/acknowledge; true on success. */
export async function acknowledgeAlert(id: string): Promise<boolean> {
  return (await acknowledgeAlertResult(id)).ok;
}

/**
 * Open the employee profile at the section the alert concerns: switch the workspace to People (menu id, a
 * string), park the request for a People screen that is still mounting, and tell a mounted one directly.
 */
export function openAlert(alert: Pick<ComplianceAlert, "employeeId" | "category">) {
  const detail = navigationFor(alert);
  const request: EmployeeOpenRequest = { employeeId: detail.employeeId, section: detail.section };
  try { window.sessionStorage.setItem(PENDING_EMPLOYEE_KEY, JSON.stringify({ ...request, at: Date.now() })); } catch { /* Storage blocked: the event below still reaches a mounted People screen. */ }
  window.dispatchEvent(new CustomEvent("nucleus:navigate_tab", { detail: detail.menu }));
  window.dispatchEvent(new CustomEvent(OPEN_EMPLOYEE_EVENT, { detail: request }));
}

/** Read and clear the parked open request (null when there is none or it is stale). */
export function takePendingEmployee(): EmployeeOpenRequest | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_EMPLOYEE_KEY);
    if (raw === null) return null;
    window.sessionStorage.removeItem(PENDING_EMPLOYEE_KEY);
    return parseOpenRequest(raw, Date.now());
  } catch {
    return null;
  }
}

/**
 * People screens: receive "open this employee at this section" requests from alerts (parked or live).
 * `onRequest` may run before the directory has loaded; the caller keeps the request until it can apply it.
 */
export function useEmployeeOpenRequests(onRequest: (request: EmployeeOpenRequest) => void) {
  const handler = useRef(onRequest);
  useEffect(() => { handler.current = onRequest; }, [onRequest]);
  useEffect(() => {
    const parked = takePendingEmployee();
    if (parked) handler.current(parked);
    const onOpen = (event: Event) => {
      const request = parseOpenRequest((event as CustomEvent<unknown>).detail);
      if (!request) return;
      // Consumed here: a People screen mounting later must not open it again.
      takePendingEmployee();
      handler.current(request);
    };
    window.addEventListener(OPEN_EMPLOYEE_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_EMPLOYEE_EVENT, onOpen);
  }, []);
}
