import { describe, expect, it } from "vitest";
import type { ComplianceAlert } from "@/lib/compliance-alerts";
import {
  EMPTY_PREFS, asApprovalItems, asCompanyNames, asNotificationListing, bellCounts, buildDigest, buildFeed, countdown, daysLeft,
  isHidden, matchesDigest, matchesTab, parsePrefs, prunePrefs, timeGroup, viewFor, type FeedItem, type LocalPrefs,
} from "./model";

// Wednesday 25 Nov 2026, 10:00 local time. Monday of that week is 23 Nov.
const NOW = new Date(2026, 10, 25, 10, 0, 0);
const at = (y: number, m: number, d: number, h = 9) => new Date(y, m, d, h, 0, 0).toISOString();

function alert(over: Partial<ComplianceAlert> & Pick<ComplianceAlert, "id">): ComplianceAlert {
  return {
    employeeId: "emp-1", employeeName: "Synthetic One", employeeCode: "E1", companyId: "co-1", rootGroupId: null,
    category: "VISA_EXPIRY", severity: "WARNING", title: "Visa expiry", triggerDate: "2026-12-15", daysRemaining: 20,
    status: "ACTIVE", acknowledgedBy: null, acknowledgedAt: null, ...over,
  };
}

function feed(): FeedItem[] {
  return buildFeed({
    alerts: [
      alert({ id: "a1", severity: "CRITICAL", triggerDate: "2026-11-30", daysRemaining: 5 }),
      alert({ id: "a2", severity: "CRITICAL", triggerDate: "2026-11-23", daysRemaining: -2, employeeId: "emp-2" }),
      alert({ id: "a3", category: "WORK_PERMIT_EXPIRY", triggerDate: "2026-12-20", employeeId: "emp-1" }),
      alert({ id: "a4", category: "DOCUMENT_EXPIRY", severity: "INFO", triggerDate: "2027-02-01", companyId: null }),
      alert({ id: "a5", category: "CUSTOM_DATE_ALERT", severity: "INFO", triggerDate: "2027-02-10", status: "ACKNOWLEDGED" }),
    ],
    approvals: [{ id: "p1", version: 3, resource: "leave", title: "Leave request", status: "submitted", feature: "Leave", actions: ["approve", "reject"], updatedAt: at(2026, 10, 24), href: null }],
    notifications: [
      { id: "n1", attributes: { title: "Leave decided", read: false, event_type: "leave.approved", legal_entity_name: "Synthetic Sub Ltd" }, created_at: at(2026, 10, 25) },
      { id: "n2", attributes: { title: "You were mentioned", read: true, event_type: "comment.mention" }, created_at: at(2026, 10, 23) },
      { id: "n3", attributes: { title: "Payroll finalized", read: false, company_id: "co-1" }, created_at: at(2026, 9, 2) },
    ],
    companies: { "co-1": "Synthetic Group Pvt Ltd" },
  });
}

const byKey = (items: FeedItem[], key: string) => {
  const found = items.find((i) => i.key === key);
  if (!found) throw new Error(`missing ${key}`);
  return found;
};

describe("countdown", () => {
  it("labels future, same-day and past expiries", () => {
    expect(countdown(5)).toEqual({ kind: "expires", days: 5 });
    expect(countdown(0)).toEqual({ kind: "today", days: 0 });
    expect(countdown(-2)).toEqual({ kind: "expired", days: 2 });
  });
  it("recomputes days from the trigger date, falling back to the stored value", () => {
    expect(daysLeft({ triggerDate: "2026-11-30", daysRemaining: 99 }, "2026-11-25")).toBe(5);
    expect(daysLeft({ triggerDate: "bad", daysRemaining: 7 }, "2026-11-25")).toBe(7);
  });
});

describe("timeGroup", () => {
  it("groups into today, yesterday, earlier this week and older", () => {
    expect(timeGroup(at(2026, 10, 25, 1), NOW)).toBe("today");
    expect(timeGroup(at(2026, 10, 24, 23), NOW)).toBe("yesterday");
    expect(timeGroup(at(2026, 10, 23), NOW)).toBe("week");
    expect(timeGroup(at(2026, 10, 22), NOW)).toBe("older");
    expect(timeGroup(null, NOW)).toBe("today");
    expect(timeGroup("not a date", NOW)).toBe("older");
  });
  it("puts yesterday ahead of the week boundary on a Monday", () => {
    const monday = new Date(2026, 10, 23, 8);
    expect(timeGroup(at(2026, 10, 22), monday)).toBe("yesterday");
    expect(timeGroup(at(2026, 10, 21), monday)).toBe("older");
  });
});

describe("feed building and filters", () => {
  it("resolves the entity pill from the company map or the record's own name", () => {
    const items = feed();
    expect(byKey(items, "alert:a1").entityName).toBe("Synthetic Group Pvt Ltd");
    expect(byKey(items, "alert:a4").entityName).toBeNull();
    expect(byKey(items, "notification:n1").entityName).toBe("Synthetic Sub Ltd");
    expect(byKey(items, "notification:n3").entityName).toBe("Synthetic Group Pvt Ltd");
  });
  it("routes items to tabs", () => {
    const items = feed();
    const keys = (tab: Parameters<typeof matchesTab>[1]) => items.filter((i) => matchesTab(i, tab)).map((i) => i.key);
    expect(keys("all")).toHaveLength(9);
    expect(keys("critical")).toEqual(["alert:a1", "alert:a2"]);
    expect(keys("approvals")).toEqual(["approval:leave:p1"]);
    expect(keys("compliance")).toEqual(["alert:a1", "alert:a2", "alert:a3", "alert:a4"]);
    expect(keys("mentions")).toEqual(["notification:n2"]);
  });
  it("pins critical alerts soonest-first and groups the rest by time", () => {
    const view = viewFor(feed(), { tab: "all", digest: null, prefs: EMPTY_PREFS, now: NOW });
    expect(view.pinned.map((i) => i.key)).toEqual(["alert:a2", "alert:a1"]);
    expect(view.groups.map((g) => g.group)).toEqual(["today", "yesterday", "week", "older"]);
    expect(view.groups[0]?.items.map((i) => i.key)).toEqual(["alert:a3", "alert:a4", "alert:a5", "notification:n1"]);
    expect(view.total).toBe(9);
  });
  it("applies a digest filter on top of the tab", () => {
    const view = viewFor(feed(), { tab: "all", digest: "visa-soon", prefs: EMPTY_PREFS, now: NOW });
    expect([...view.pinned, ...view.groups.flatMap((g) => g.items)].map((i) => i.key)).toEqual(["alert:a1", "alert:a3"]);
    expect(matchesDigest(byKey(feed(), "alert:a2"), "expired", "2026-11-25")).toBe(true);
  });
});

describe("local preferences", () => {
  const prefs: LocalPrefs = { snoozed: { "notification:n1": NOW.getTime() + 1000, "alert:a1": NOW.getTime() + 1000 }, archived: { "approval:leave:p1": true } };
  it("hides snoozed and archived items but never pinned critical alerts", () => {
    const items = feed();
    expect(isHidden(byKey(items, "notification:n1"), prefs, NOW.getTime())).toBe(true);
    expect(isHidden(byKey(items, "notification:n1"), prefs, NOW.getTime() + 2000)).toBe(false);
    expect(isHidden(byKey(items, "approval:leave:p1"), prefs, NOW.getTime())).toBe(true);
    expect(isHidden(byKey(items, "alert:a1"), prefs, NOW.getTime())).toBe(false);
  });
  it("parses defensively and prunes stale keys", () => {
    expect(parsePrefs("{bad")).toEqual({ snoozed: {}, archived: {} });
    expect(parsePrefs(JSON.stringify({ snoozed: { a: 5, b: "x" }, archived: { c: true, d: 1 } }))).toEqual({ snoozed: { a: 5 }, archived: { c: true } });
    expect(prunePrefs({ snoozed: { a: 10, b: 1 }, archived: { c: true, gone: true } }, new Set(["a", "b", "c"]), 5)).toEqual({ snoozed: { a: 10 }, archived: { c: true } });
  });
});

describe("bell counts and digest", () => {
  it("uses server totals, subtracts locally hidden unread items and adds approvals", () => {
    const totals = { notificationsUnread: 12, alertsActive: 4, alertsCritical: 2 };
    expect(bellCounts(feed(), totals, EMPTY_PREFS, NOW.getTime())).toEqual({ unread: 17, critical: 2 });
    const prefs: LocalPrefs = { snoozed: { "notification:n1": NOW.getTime() + 1000 }, archived: { "approval:leave:p1": true, "alert:a3": true } };
    expect(bellCounts(feed(), totals, prefs, NOW.getTime())).toEqual({ unread: 14, critical: 2 });
  });
  it("summarises distinct employees with visas expiring soon and other groups", () => {
    expect(buildDigest(feed(), EMPTY_PREFS, NOW)).toEqual([
      { filter: "visa-soon", count: 1 },
      { filter: "expired", count: 1 },
      { filter: "documents", count: 1 },
      { filter: "approvals", count: 1 },
      { filter: "unread", count: 2 },
    ]);
    expect(buildDigest([], EMPTY_PREFS, NOW)).toEqual([]);
  });
});

describe("payload normalisers", () => {
  it("accepts the API shapes and drops malformed rows", () => {
    expect(asApprovalItems([{ id: "x", resource: "leave", version: "2", actions: ["approve", 3] }, { id: 1 }, null])).toEqual([
      { id: "x", version: 2, resource: "leave", title: "x", status: "", feature: "leave", actions: ["approve"], updatedAt: null, href: null },
    ]);
    expect(asNotificationListing({ items: [{ id: "n", attributes: null, created_at: "2026-11-25T00:00:00Z" }, { id: 2 }], unread: "3" })).toEqual({
      items: [{ id: "n", attributes: {}, created_at: "2026-11-25T00:00:00Z" }], unread: 3,
    });
    expect(asNotificationListing(null)).toBeNull();
    expect(asCompanyNames([{ id: "c", name: "Co" }, { id: "d", name: "" }, "x"])).toEqual({ c: "Co" });
  });
});

describe("notification centre: tones, decisions, open targets", () => {
  it("colours cards by type", async () => {
    const { toneOf } = await import("./model");
    const alert = (severity: "CRITICAL" | "WARNING" | "INFO") => ({ kind: "alert", key: "a", id: "a", title: "", createdAt: null, entityName: null, read: false, critical: severity === "CRITICAL", alert: { severity } }) as unknown as Parameters<typeof toneOf>[0];
    const notice = (signal: string) => ({ kind: "notification", key: "n", id: "n", title: "", createdAt: null, entityName: null, body: null, mention: false, read: false, critical: false, signal }) as Parameters<typeof toneOf>[0];
    expect(toneOf(alert("CRITICAL"))).toBe("critical");
    expect(toneOf(alert("WARNING"))).toBe("warning");
    expect(toneOf(alert("INFO"))).toBe("info");
    expect(toneOf(notice("leave.approved"))).toBe("success");
    expect(toneOf(notice("payroll_run_failed"))).toBe("critical");
    expect(toneOf(notice("timesheet returned"))).toBe("warning");
    expect(toneOf(notice("announcement"))).toBe("info");
  });
  it("knows what each decision needs", async () => {
    const { decisionRequirement, MIN_DECISION_REASON, MIN_VERIFIER_REMARKS } = await import("./model");
    expect(decisionRequirement("tickets", "assign")).toEqual({ kind: "screen" });
    expect(decisionRequirement("assets", "allocate")).toEqual({ kind: "screen" });
    expect(decisionRequirement("assets", "return")).toEqual({ kind: "screen" });
    expect(decisionRequirement("timesheets", "return")).toEqual({ kind: "inline", minReason: MIN_DECISION_REASON, fields: [] });
    expect(decisionRequirement("expenses", "reimburse")).toEqual({ kind: "inline", minReason: MIN_DECISION_REASON, fields: ["paymentReference"] });
    expect(decisionRequirement("filings", "accept")).toEqual({ kind: "inline", minReason: MIN_DECISION_REASON, fields: ["acknowledgementReference"] });
    expect(decisionRequirement("taxDeclarations", "reject").kind === "inline" && decisionRequirement("taxDeclarations", "reject")).toMatchObject({ minReason: MIN_VERIFIER_REMARKS });
  });
  it("maps approval links to menu ids", async () => {
    const { approvalMenu } = await import("./model");
    expect(approvalMenu({ href: "/travel?section=operations%2Fexpenses" })).toBe("ops_travel");
    expect(approvalMenu({ href: "/unknown?section=x" })).toBeNull();
    expect(approvalMenu({ href: null })).toBeNull();
  });
});
