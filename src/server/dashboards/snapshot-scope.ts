/**
 * Pure rules for dashboard read models (ADR NEW_0014). No I/O, so they are unit-tested directly.
 *
 * scope_key is the authorisation slice a snapshot was computed for. Every builder runs under the
 * caller's own Access (row data scope and field masking included), so the key is the membership:
 * a payload is only ever served back to the membership it was computed for, in the tenant it was
 * computed in. The tenant is part of the primary key and of the RLS policy, never of scope_key alone.
 */
export const DASHBOARDS = ["people-command-centre", "hr-operations-console", "manager-cockpit", "employee-home"] as const;
export type DashboardId = (typeof DASHBOARDS)[number];

/** Seconds after which a clean snapshot is still recomputed in the background (env DASH_SNAPSHOT_MAX_AGE_SECONDS). */
export const DEFAULT_MAX_AGE_SECONDS = 300;

/** day = the UTC date the builders compute "today" from, so a snapshot never outlives its day. */
export type ScopeInput = { tenantId: string; membershipId: string; day: string };

export function snapshotScopeKey(dashboard: DashboardId, scope: ScopeInput): string {
  const prefix = dashboard === "employee-home" ? "user" : dashboard === "manager-cockpit" ? "manager" : "member";
  return `${prefix}:${scope.membershipId}:${scope.day}`;
}

export type SnapshotRow = {
  tenant_id: string;
  scope_key: string;
  payload: unknown;
  refreshed_at: string | Date;
  dirty_at: string | Date | null;
};

export type SnapshotDecision = "fresh" | "stale" | "missing";

/**
 * fresh: serve it. stale: serve it and recompute in the background. missing (or a row that does not
 * belong to this tenant and slice, which RLS and the key make impossible; checked anyway): live compute.
 */
export function decideSnapshot(
  row: SnapshotRow | undefined,
  expected: { tenantId: string; scopeKey: string },
  nowMs: number,
  maxAgeSeconds: number,
): SnapshotDecision {
  if (!row || row.tenant_id !== expected.tenantId || row.scope_key !== expected.scopeKey) return "missing";
  const refreshed = new Date(row.refreshed_at).getTime();
  if (!Number.isFinite(refreshed)) return "missing";
  if (row.dirty_at && new Date(row.dirty_at).getTime() > refreshed) return "stale";
  return nowMs - refreshed > maxAgeSeconds * 1000 ? "stale" : "fresh";
}

export function maxAgeSeconds(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : DEFAULT_MAX_AGE_SECONDS;
}
