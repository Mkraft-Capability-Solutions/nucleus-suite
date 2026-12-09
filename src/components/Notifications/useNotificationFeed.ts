"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import type { ComplianceAlert } from "@/lib/compliance-alerts";
import { acknowledgeAlertResult, useComplianceAlerts, type MutationResult } from "@/components/Workspace/useComplianceAlerts";
import {
  EMPTY_PREFS, SNOOZE_MS, asApprovalItems, asCompanyNames, asNotificationListing, buildFeed, parsePrefs, prunePrefs,
  type ApprovalItem, type FeedItem, type LocalPrefs, type NotificationListing,
} from "./model";

/**
 * Data for the notification centre. Server state: notifications (GET /api/v1/notifications, mark read via
 * POST /api/v1/notifications/{id}/read), compliance alerts (shared poller in useComplianceAlerts, acknowledge
 * via PATCH /api/v1/alerts/{id}/acknowledge), the approval queue (GET/POST /api/v1/workspace/approvals) and
 * company names for the entity pill (GET /api/v1/organization/companies).
 * Snooze and archive have no server API: they are kept per user and organisation in this browser.
 */

const NOTIFICATIONS = "/api/v1/notifications";
const APPROVALS = "/api/v1/workspace/approvals";
const COMPANIES = "/api/v1/organization/companies";
const ALERT_QUERY = "pageSize=50";
const PREFS_PREFIX = "nucleus.notifications.prefs.v1";

export type SourceState = "loading" | "ready" | "error" | "unavailable";
type ErrorEnvelope = { error?: { message?: string } };

async function getJson(url: string, signal?: AbortSignal): Promise<{ status: SourceState; data: unknown }> {
  const response = await fetch(url, { signal, cache: "no-store" });
  if (response.status === 401 || response.status === 403) return { status: "unavailable", data: null };
  const body = (await response.json().catch(() => null)) as { data?: unknown } | null;
  if (!response.ok || !body) return { status: "error", data: null };
  return { status: "ready", data: body.data };
}

function readPrefs(key: string | null): LocalPrefs {
  if (!key) return EMPTY_PREFS;
  try { return parsePrefs(window.localStorage.getItem(key)); } catch { return EMPTY_PREFS; }
}

function writePrefs(key: string | null, prefs: LocalPrefs): void {
  if (!key) return;
  try { window.localStorage.setItem(key, JSON.stringify(prefs)); } catch { /* Storage blocked: the preference lasts for this page view only. */ }
}

export type DecisionResult = MutationResult;

export function useNotificationFeed() {
  const { user } = useAuth() as { user: { id?: string; tenantId?: string } | null };
  const prefsKey = user?.id ? `${PREFS_PREFIX}:${user.tenantId ?? "-"}:${user.id}` : null;

  const alertsHook = useComplianceAlerts(ALERT_QUERY);
  const [listing, setListing] = useState<{ status: SourceState; value: NotificationListing | null }>({ status: "loading", value: null });
  const [approvals, setApprovals] = useState<{ status: SourceState; items: ApprovalItem[] }>({ status: "loading", items: [] });
  const [companies, setCompanies] = useState<Record<string, string>>({});
  const [prefs, setPrefs] = useState<LocalPrefs>(EMPTY_PREFS);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => { setPrefs(readPrefs(prefsKey)); }, [prefsKey]);

  const loadNotifications = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await getJson(NOTIFICATIONS, signal);
      const value = result.status === "ready" ? asNotificationListing(result.data) : null;
      setListing({ status: result.status === "ready" && !value ? "error" : result.status, value });
    } catch {
      if (!signal?.aborted) setListing((current) => ({ status: "error", value: current.value }));
    }
  }, []);

  const loadApprovals = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await getJson(APPROVALS, signal);
      setApprovals({ status: result.status, items: result.status === "ready" ? asApprovalItems(result.data) : [] });
    } catch {
      if (!signal?.aborted) setApprovals((current) => ({ status: "error", items: current.items }));
    }
  }, []);

  const loadCompanies = useCallback(async (signal?: AbortSignal) => {
    try {
      const result = await getJson(COMPANIES, signal);
      // The pill is optional: without company names cards simply show no pill.
      if (result.status === "ready") setCompanies(asCompanyNames(result.data));
    } catch {
      if (!signal?.aborted) setCompanies({});
    }
  }, []);

  const reloadAlerts = alertsHook.reload;
  const refresh = useCallback(() => {
    setNowMs(Date.now());
    void loadNotifications();
    void loadApprovals();
    void reloadAlerts();
  }, [loadNotifications, loadApprovals, reloadAlerts]);

  useEffect(() => {
    const controller = new AbortController();
    void loadNotifications(controller.signal);
    void loadApprovals(controller.signal);
    void loadCompanies(controller.signal);
    return () => controller.abort();
  }, [loadNotifications, loadApprovals, loadCompanies]);

  const alertsState = alertsHook.state;
  const alertItems: ComplianceAlert[] = useMemo(() => (alertsState.status === "ready" ? alertsState.data.items : []), [alertsState]);
  const alertsStatus: SourceState = alertsState.status;

  const items: FeedItem[] = useMemo(
    () => buildFeed({ alerts: alertItems, approvals: approvals.items, notifications: listing.value?.items ?? [], companies }),
    [alertItems, approvals.items, listing.value, companies],
  );

  // Keep stored preferences bounded once every source has loaded.
  const allReady = alertsStatus !== "loading" && alertsStatus !== "error" && approvals.status !== "loading" && approvals.status !== "error" && listing.status === "ready";
  useEffect(() => {
    if (!allReady || !prefsKey) return;
    const pruned = prunePrefs(readPrefs(prefsKey), new Set(items.map((item) => item.key)), Date.now());
    writePrefs(prefsKey, pruned);
    setPrefs(pruned);
  }, [allReady, items, prefsKey]);

  const updatePrefs = useCallback((change: (current: LocalPrefs) => LocalPrefs) => {
    setPrefs((current) => {
      const next = change(current);
      writePrefs(prefsKey, next);
      return next;
    });
    setNowMs(Date.now());
  }, [prefsKey]);

  const snooze = useCallback((item: FeedItem) => updatePrefs((p) => ({ ...p, snoozed: { ...p.snoozed, [item.key]: Date.now() + SNOOZE_MS } })), [updatePrefs]);
  const archive = useCallback((item: FeedItem) => updatePrefs((p) => ({ ...p, archived: { ...p.archived, [item.key]: true } })), [updatePrefs]);

  /** Mark one notification read; only the notification list is reloaded. */
  const markRead = useCallback(async (id: string): Promise<DecisionResult> => {
    try {
      const response = await fetch(`${NOTIFICATIONS}/${encodeURIComponent(id)}/read`, { method: "POST" });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as ErrorEnvelope | null;
        return { ok: false, message: body?.error?.message ?? null, network: false };
      }
      await loadNotifications();
      return { ok: true, message: null, network: false };
    } catch {
      return { ok: false, message: null, network: true };
    }
  }, [loadNotifications]);

  /** Acknowledge one alert; the alert lists reload through `nucleus:alerts-changed`. */
  const acknowledge = useCallback((alert: ComplianceAlert) => acknowledgeAlertResult(alert.id), []);

  /** Decide one approval: Idempotency-Key supplied by the caller (reused on retry), If-Match = item version. */
  const decide = useCallback(async (item: ApprovalItem, decision: string, reason: string, key: string, extra: Readonly<Record<string, string>> = {}): Promise<DecisionResult> => {
    try {
      const response = await fetch(APPROVALS, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key, "If-Match": String(item.version) },
        body: JSON.stringify({ resource: item.resource, id: item.id, decision, reason, ...extra }),
      });
      const body = (await response.json().catch(() => null)) as ErrorEnvelope | null;
      if (!response.ok) return { ok: false, message: body?.error?.message ?? null, network: false };
      setApprovals((current) => ({ ...current, items: current.items.filter((row) => !(row.id === item.id && row.resource === item.resource)) }));
      return { ok: true, message: null, network: false };
    } catch {
      return { ok: false, message: null, network: true };
    }
  }, []);

  const totals = {
    notificationsUnread: listing.value?.unread ?? 0,
    alertsActive: alertsState.status === "ready" ? alertsState.data.counts.active : 0,
    alertsCritical: alertsState.status === "ready" ? alertsState.data.counts.critical : 0,
  };

  return {
    items, prefs, nowMs, totals, refresh, snooze, archive, markRead, acknowledge, decide,
    status: { notifications: listing.status, alerts: alertsStatus, approvals: approvals.status },
  };
}
