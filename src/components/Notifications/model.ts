/**
 * Notification centre model: pure helpers shared by the bell, the drawer and their tests. No React, no fetch.
 *
 * Three server sources are merged into one feed:
 *  - compliance alerts   GET /api/v1/alerts               (visa, work permit, expat, document, date custom field)
 *  - approval queue      GET /api/v1/workspace/approvals  (items the caller may decide)
 *  - notifications       GET /api/v1/notifications        (the caller's own in-app notifications)
 */

import { alertHeadline, daysBetween, type AlertCategory, type AlertSeverity, type ComplianceAlert } from "@/lib/compliance-alerts";

export const NOTIFICATION_TABS = ["all", "critical", "approvals", "compliance", "mentions"] as const;
export type NotificationTab = (typeof NOTIFICATION_TABS)[number];

export const TIME_GROUPS = ["today", "yesterday", "week", "older"] as const;
export type TimeGroup = (typeof TIME_GROUPS)[number];

/** Categories shown under "Visa & compliance". */
export const COMPLIANCE_CATEGORIES: ReadonlySet<AlertCategory> = new Set<AlertCategory>(["VISA_EXPIRY", "WORK_PERMIT_EXPIRY", "EXPAT_COMPLIANCE", "DOCUMENT_EXPIRY"]);
/** Categories counted as an employee's right to work (visa digest line, "Send reminder"). */
export const VISA_CATEGORIES: ReadonlySet<AlertCategory> = new Set<AlertCategory>(["VISA_EXPIRY", "WORK_PERMIT_EXPIRY", "EXPAT_COMPLIANCE"]);
/** Window, in days, of the "expiring soon" digest line. */
export const DIGEST_WINDOW_DAYS = 30;
/** Snooze length for the quick control. */
export const SNOOZE_MS = 2 * 60 * 60 * 1000;

export type NotificationRow = { id: string; attributes: Record<string, unknown>; created_at: string };
export type NotificationListing = { items: NotificationRow[]; unread: number };
export type ApprovalItem = { id: string; version: number; resource: string; title: string; status: string; feature: string; actions: string[]; updatedAt: string | null; href: string | null };

type Common = { key: string; id: string; title: string; createdAt: string | null; entityName: string | null };
export type AlertFeedItem = Common & { kind: "alert"; alert: ComplianceAlert; read: boolean; critical: boolean };
export type ApprovalFeedItem = Common & { kind: "approval"; approval: ApprovalItem; read: false; critical: false };
export type NoticeFeedItem = Common & { kind: "notification"; body: string | null; mention: boolean; read: boolean; critical: false; signal: string };
export type FeedItem = AlertFeedItem | ApprovalFeedItem | NoticeFeedItem;

/** Per-user local preferences: snoozed until (epoch ms) and archived, by feed key. */
export type LocalPrefs = { snoozed: Record<string, number>; archived: Record<string, true> };
export const EMPTY_PREFS: LocalPrefs = { snoozed: {}, archived: {} };

/** Countdown tag for an expiry: kind + whole days (always ≥ 0). */
export type Countdown = { kind: "expires"; days: number } | { kind: "today"; days: 0 } | { kind: "expired"; days: number };

export type DigestFilter = "visa-soon" | "expired" | "documents" | "approvals" | "unread";
export type DigestLine = { filter: DigestFilter; count: number };

// ── normalising API payloads ──────────────────────────────────────────────────────────────────────────

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() !== "" ? value : null);

export function asApprovalItems(value: unknown): ApprovalItem[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw: unknown) => {
    if (typeof raw !== "object" || raw === null) return [];
    const row = raw as Record<string, unknown>;
    if (typeof row.id !== "string" || typeof row.resource !== "string") return [];
    return [{
      id: row.id,
      version: Number(row.version) || 1,
      resource: row.resource,
      title: text(row.title) ?? row.id,
      status: text(row.status) ?? "",
      feature: text(row.feature) ?? row.resource,
      actions: Array.isArray(row.actions) ? row.actions.filter((a): a is string => typeof a === "string") : [],
      updatedAt: text(row.updatedAt),
      href: text(row.href),
    }];
  });
}

export function asNotificationListing(value: unknown): NotificationListing | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as { items?: unknown; unread?: unknown };
  if (!Array.isArray(raw.items)) return null;
  const items = raw.items.flatMap((row: unknown) => {
    if (typeof row !== "object" || row === null) return [];
    const r = row as Record<string, unknown>;
    if (typeof r.id !== "string") return [];
    const attributes = typeof r.attributes === "object" && r.attributes !== null ? (r.attributes as Record<string, unknown>) : {};
    return [{ id: r.id, attributes, created_at: text(r.created_at) ?? "" }];
  });
  return { items, unread: Number(raw.unread) || 0 };
}

/** Company id → legal name, from GET /api/v1/organization/companies (data[]). */
export function asCompanyNames(value: unknown): Record<string, string> {
  if (!Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const row of value) {
    if (typeof row !== "object" || row === null) continue;
    const r = row as Record<string, unknown>;
    const name = text(r.name);
    if (typeof r.id === "string" && name) out[r.id] = name;
  }
  return out;
}

// ── building the feed ────────────────────────────────────────────────────────────────────────────────

export function buildFeed(input: {
  alerts: readonly ComplianceAlert[];
  approvals: readonly ApprovalItem[];
  notifications: readonly NotificationRow[];
  companies: Readonly<Record<string, string>>;
}): FeedItem[] {
  const alerts: FeedItem[] = input.alerts.map((alert) => ({
    kind: "alert",
    key: `alert:${alert.id}`,
    id: alert.id,
    // The card names the employee on its own line: do not repeat the name in the title.
    title: alertHeadline(alert.title, alert.employeeName),
    // Alerts carry no creation time: they describe the record's state as of today's evaluation.
    createdAt: null,
    entityName: (alert.companyId && input.companies[alert.companyId]) || null,
    alert,
    read: alert.status !== "ACTIVE",
    critical: alert.severity === "CRITICAL",
  }));
  const approvals: FeedItem[] = input.approvals.map((approval) => ({
    kind: "approval",
    key: `approval:${approval.resource}:${approval.id}`,
    id: approval.id,
    title: approval.title,
    createdAt: approval.updatedAt,
    entityName: null,
    approval,
    read: false,
    critical: false,
  }));
  const notices: FeedItem[] = input.notifications.map((row) => {
    const a = row.attributes;
    const eventType = text(a.event_type) ?? "";
    const companyId = text(a.company_id) ?? text(a.legal_entity_id);
    return {
      kind: "notification",
      key: `notification:${row.id}`,
      id: row.id,
      title: text(a.title) ?? "",
      body: text(a.body),
      createdAt: row.created_at || null,
      entityName: text(a.legal_entity_name) ?? text(a.company_name) ?? (companyId ? input.companies[companyId] ?? null : null),
      mention: eventType.toLowerCase().includes("mention") || a.mention === true,
      signal: [text(a.severity), text(a.status), text(a.type), eventType].filter(Boolean).join(" ").toLowerCase(),
      read: a.read === true,
      critical: false,
    };
  });
  return [...alerts, ...approvals, ...notices];
}

/** Effective days to expiry: recomputed from the trigger date against `today` (YYYY-MM-DD), else the stored value. */
export function daysLeft(alert: Pick<ComplianceAlert, "triggerDate" | "daysRemaining">, today: string): number {
  return daysBetween(today, alert.triggerDate) ?? alert.daysRemaining;
}

export function countdown(days: number): Countdown {
  if (days > 0) return { kind: "expires", days };
  if (days === 0) return { kind: "today", days: 0 };
  return { kind: "expired", days: -days };
}

/** Local calendar date of `date` as YYYY-MM-DD. */
export function localIsoDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * Time group of an item: today, yesterday, earlier this (Monday-based) week, older. Items with no
 * timestamp (compliance alerts: current state) and future timestamps count as today.
 */
export function timeGroup(createdAt: string | null, now: Date): TimeGroup {
  if (!createdAt) return "today";
  const at = new Date(createdAt);
  if (Number.isNaN(at.getTime())) return "older";
  const today = startOfDay(now);
  const day = startOfDay(at);
  if (day >= today) return "today";
  const yesterday = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  if (day >= yesterday) return "yesterday";
  const mondayOffset = (now.getDay() + 6) % 7;
  const weekStart = startOfDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset));
  return day >= weekStart ? "week" : "older";
}

// ── visibility, tabs, pinning ────────────────────────────────────────────────────────────────────────

/** Pinned: critical compliance alerts, kept at the top until the alert is resolved; they cannot be snoozed or archived. */
export function isPinned(item: FeedItem): boolean {
  return item.kind === "alert" && item.critical;
}

export function isHidden(item: FeedItem, prefs: LocalPrefs, nowMs: number): boolean {
  if (isPinned(item)) return false;
  if (prefs.archived[item.key]) return true;
  const until = prefs.snoozed[item.key];
  return until !== undefined && until > nowMs;
}

export function matchesTab(item: FeedItem, tab: NotificationTab): boolean {
  switch (tab) {
    case "all": return true;
    case "critical": return item.critical;
    case "approvals": return item.kind === "approval";
    case "compliance": return item.kind === "alert" && COMPLIANCE_CATEGORIES.has(item.alert.category);
    case "mentions": return item.kind === "notification" && item.mention;
    default: {
      const exhaustive: never = tab;
      return exhaustive;
    }
  }
}

export function matchesDigest(item: FeedItem, filter: DigestFilter, today: string): boolean {
  switch (filter) {
    case "visa-soon": {
      if (item.kind !== "alert" || !VISA_CATEGORIES.has(item.alert.category)) return false;
      const days = daysLeft(item.alert, today);
      return days >= 0 && days <= DIGEST_WINDOW_DAYS;
    }
    case "expired": return item.kind === "alert" && daysLeft(item.alert, today) < 0;
    case "documents": return item.kind === "alert" && item.alert.category === "DOCUMENT_EXPIRY";
    case "approvals": return item.kind === "approval";
    case "unread": return !item.read;
    default: {
      const exhaustive: never = filter;
      return exhaustive;
    }
  }
}

const SEVERITY_RANK: Record<AlertSeverity, number> = { CRITICAL: 0, WARNING: 1, INFO: 2 };

function newestFirst(a: FeedItem, b: FeedItem): number {
  const ta = a.createdAt ? Date.parse(a.createdAt) : Number.POSITIVE_INFINITY;
  const tb = b.createdAt ? Date.parse(b.createdAt) : Number.POSITIVE_INFINITY;
  if (ta !== tb) return tb > ta ? 1 : -1;
  if (a.kind === "alert" && b.kind === "alert") {
    const rank = SEVERITY_RANK[a.alert.severity] - SEVERITY_RANK[b.alert.severity];
    return rank !== 0 ? rank : a.alert.triggerDate.localeCompare(b.alert.triggerDate);
  }
  return a.key.localeCompare(b.key);
}

export type FeedView = { pinned: FeedItem[]; groups: Array<{ group: TimeGroup; items: FeedItem[] }>; total: number };

/** The list the drawer renders for one tab (and optional digest filter): pinned first, then time groups. */
export function viewFor(items: readonly FeedItem[], opts: { tab: NotificationTab; digest: DigestFilter | null; prefs: LocalPrefs; now: Date }): FeedView {
  const nowMs = opts.now.getTime();
  const today = localIsoDate(opts.now);
  const visible = items.filter((item) => !isHidden(item, opts.prefs, nowMs) && matchesTab(item, opts.tab) && (!opts.digest || matchesDigest(item, opts.digest, today)));
  const pinned = visible.filter(isPinned).sort((a, b) => (a.kind === "alert" && b.kind === "alert" ? daysLeft(a.alert, today) - daysLeft(b.alert, today) : 0));
  const rest = visible.filter((item) => !isPinned(item)).sort(newestFirst);
  const groups = TIME_GROUPS.map((group) => ({ group, items: rest.filter((item) => timeGroup(item.createdAt, opts.now) === group) })).filter((g) => g.items.length > 0);
  return { pinned, groups, total: visible.length };
}

// ── counts and digest ────────────────────────────────────────────────────────────────────────────────

export type ServerTotals = { notificationsUnread: number; alertsActive: number; alertsCritical: number };

/**
 * Bell counts. Server totals are authoritative (the lists are paged); loaded items the user snoozed or
 * archived on this device are subtracted. Critical = active critical alerts (never hidden).
 */
export function bellCounts(items: readonly FeedItem[], totals: ServerTotals, prefs: LocalPrefs, nowMs: number): { unread: number; critical: number } {
  let hiddenNotices = 0;
  let hiddenAlerts = 0;
  let approvals = 0;
  for (const item of items) {
    const hidden = isHidden(item, prefs, nowMs);
    if (item.kind === "approval") { if (!hidden) approvals += 1; continue; }
    if (!hidden || item.read) continue;
    if (item.kind === "notification") hiddenNotices += 1;
    else hiddenAlerts += 1;
  }
  const unread = Math.max(0, totals.notificationsUnread - hiddenNotices) + Math.max(0, totals.alertsActive - hiddenAlerts) + approvals;
  return { unread, critical: Math.max(0, totals.alertsCritical) };
}

/** Grouped summary lines computed from the loaded items (no model call). Visa lines count distinct employees. */
export function buildDigest(items: readonly FeedItem[], prefs: LocalPrefs, now: Date): DigestLine[] {
  const today = localIsoDate(now);
  const nowMs = now.getTime();
  const visible = items.filter((item) => !isHidden(item, prefs, nowMs));
  const visaEmployees = new Set<string>();
  let expired = 0;
  let documents = 0;
  let approvals = 0;
  let unread = 0;
  for (const item of visible) {
    if (matchesDigest(item, "visa-soon", today) && item.kind === "alert") visaEmployees.add(item.alert.employeeId);
    if (matchesDigest(item, "expired", today)) expired += 1;
    if (matchesDigest(item, "documents", today)) documents += 1;
    if (item.kind === "approval") approvals += 1;
    if (item.kind === "notification" && !item.read) unread += 1;
  }
  const lines: DigestLine[] = [
    { filter: "visa-soon", count: visaEmployees.size },
    { filter: "expired", count: expired },
    { filter: "documents", count: documents },
    { filter: "approvals", count: approvals },
    { filter: "unread", count: unread },
  ];
  return lines.filter((line) => line.count > 0);
}

// ── local preferences ────────────────────────────────────────────────────────────────────────────────

export function parsePrefs(raw: string | null): LocalPrefs {
  if (!raw) return { snoozed: {}, archived: {} };
  try {
    const value = JSON.parse(raw) as { snoozed?: unknown; archived?: unknown };
    const snoozed: Record<string, number> = {};
    const archived: Record<string, true> = {};
    if (value.snoozed && typeof value.snoozed === "object") {
      for (const [k, v] of Object.entries(value.snoozed as Record<string, unknown>)) if (typeof v === "number" && Number.isFinite(v)) snoozed[k] = v;
    }
    if (value.archived && typeof value.archived === "object") {
      for (const [k, v] of Object.entries(value.archived as Record<string, unknown>)) if (v === true) archived[k] = true;
    }
    return { snoozed, archived };
  } catch {
    return { snoozed: {}, archived: {} };
  }
}

/** Drop expired snoozes and archive entries for items no longer loaded, so storage stays bounded. */
export function prunePrefs(prefs: LocalPrefs, liveKeys: ReadonlySet<string>, nowMs: number): LocalPrefs {
  const snoozed: Record<string, number> = {};
  const archived: Record<string, true> = {};
  for (const [k, until] of Object.entries(prefs.snoozed)) if (until > nowMs && liveKeys.has(k)) snoozed[k] = until;
  for (const k of Object.keys(prefs.archived)) if (liveKeys.has(k)) archived[k] = true;
  return { snoozed, archived };
}

// ── card tone ───────────────────────────────────────────────────────────────────────────────────────

/** Card colour family: critical red, warning orange, success green, info blue (status tokens and their washes). */
export type CardTone = "critical" | "warning" | "success" | "info";

const CRITICAL_WORDS = /\b(critical|error|fail(ed|ure)?|reject(ed)?|breach(ed)?|overdue|expired|denied|blocked)\b/;
const WARNING_WORDS = /\b(warning|warn|due|expir(y|ing|es)|pending|return(ed)?|reminder|escalat(ed|ion)|hold)\b/;
const SUCCESS_WORDS = /\b(success|succeeded|approved|complete(d)?|done|paid|published|resolved|accepted|finali[sz]ed|reimbursed)\b/;

/** Tone of one card: alerts by severity, approvals waiting on the caller are warnings, notifications by their event words. */
export function toneOf(item: FeedItem): CardTone {
  if (item.kind === "alert") return item.alert.severity === "CRITICAL" ? "critical" : item.alert.severity === "WARNING" ? "warning" : "info";
  if (item.kind === "approval") return "warning";
  const words = item.signal.replace(/[._-]+/g, " ");
  if (CRITICAL_WORDS.test(words)) return "critical";
  if (WARNING_WORDS.test(words)) return "warning";
  if (SUCCESS_WORDS.test(words)) return "success";
  return "info";
}

// ── approval decisions ──────────────────────────────────────────────────────────────────────────────

/** Extra text the server requires with some decisions (src/server/workflows/operational-service.ts). */
export type DecisionField = "paymentReference" | "acknowledgementReference";
export type DecisionRequirement =
  | { kind: "inline"; minReason: number; fields: DecisionField[] }
  | { kind: "screen" };

export const MIN_DECISION_REASON = 3;
/** Investment declarations: rejecting, returning or partly verifying needs a fuller remark. */
export const MIN_VERIFIER_REMARKS = 10;

/**
 * What a decision needs. Decisions that need a person or a condition picked (allocate, assign, asset return)
 * are made on the record's own screen; the others are made here with a reason and any reference the server needs.
 */
export function decisionRequirement(resource: string, action: string): DecisionRequirement {
  if (action === "allocate" || action === "assign" || (resource === "assets" && action === "return")) return { kind: "screen" };
  const fields: DecisionField[] = [];
  if (action === "reimburse" || action === "finalize") fields.push("paymentReference");
  if (action === "file" || action === "accept") fields.push("acknowledgementReference");
  const fuller = resource === "taxDeclarations" && ["reject", "partiallyVerify", "return"].includes(action);
  return { kind: "inline", minReason: fuller ? MIN_VERIFIER_REMARKS : MIN_DECISION_REASON, fields };
}

/**
 * Menu item (navigation catalog id) that shows each operational module's records. The approval queue's
 * `href` points at a path the workspace does not route, so "Open" navigates by menu id instead.
 */
export const APPROVAL_MODULE_MENU: Readonly<Record<string, string>> = {
  mobility: "talent_mobility",
  projects: "ops_projects",
  statutory: "statutory_register",
  "field-workforce": "ops_field",
  accounting: "payroll_accounting",
  assets: "ops_assets",
  travel: "ops_travel",
  helpdesk: "helpdesk_ticket",
  timesheets: "ops_timesheets",
  "tax-declaration-projection": "tax_declarations",
  rosters: "ops_rosters",
  settlements: "full_and_final",
};

/** Menu id for an approval's module, from its `href` ("/travel?section=…" → "ops_travel"); null when unknown. */
export function approvalMenu(approval: Pick<ApprovalItem, "href">): string | null {
  const path = approval.href?.split("?")[0]?.replace(/^\/+/, "").split("/")[0] ?? "";
  return Object.hasOwn(APPROVAL_MODULE_MENU, path) ? APPROVAL_MODULE_MENU[path] ?? null : null;
}
