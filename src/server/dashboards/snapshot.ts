import "server-only";

import { createHash } from "node:crypto";
import { hasFailedSource } from "@/server/cockpits/source";
import { activeCompanyFilter } from "@/server/organization/active-entity";

import { after } from "next/server";
import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";
import {
  decideSnapshot,
  maxAgeSeconds,
  snapshotScopeKey,
  type DashboardId,
  type SnapshotRow,
} from "@/server/dashboards/snapshot-scope";

/**
 * Dashboard read model (ADR NEW_0014): one query reads the caller's precomputed slice; a stale slice
 * is served and recomputed after the response; a missing slice (or a database without migration 0044)
 * falls back to live compute. Correctness never depends on the snapshot existing.
 */
const UNAVAILABLE_RETRY_MS = 60_000;
let unavailableUntil = 0;
const refreshing = new Set<string>();

function isMissingRelation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "42P01";
}

async function store(access: Access, dashboard: DashboardId, scopeKey: string, payload: unknown): Promise<void> {
  // A payload with a failed feed (error or timeout, not "no data") is served but never cached: caching it would keep
  // the affected cards empty until the snapshot expires even after the cause clears.
  if (hasFailedSource(payload)) return;
  await tenantTx(access, [
    sqlClient`
      insert into dash_snapshot (tenant_id, dashboard, scope_key, payload, version, refreshed_at)
      values (${access.tenantId}, ${dashboard}, ${scopeKey}, ${JSON.stringify(payload)}::jsonb, 1, now())
      on conflict (tenant_id, dashboard, scope_key)
      do update set payload = excluded.payload, version = dash_snapshot.version + 1, refreshed_at = excluded.refreshed_at
    `,
  ]);
}

export type SnapshotResult<T> = { payload: T; snapshot: "fresh" | "stale" | "live" };

export async function readDashboard<T>(
  access: Access,
  dashboard: DashboardId,
  compute: (access: Access) => Promise<T>,
): Promise<SnapshotResult<T>> {
  // A snapshot is for one company selection: the company chosen in the header switcher is part of its key, so a
  // dashboard computed for the whole organisation is never served after a company is chosen (and the reverse).
  const companies = await activeCompanyFilter(access).catch(() => null);
  const companyKey = companies ? `:co:${createHash("sha256").update([...companies].sort().join(",")).digest("hex").slice(0, 16)}` : "";
  const scopeKey = `${snapshotScopeKey(dashboard, { tenantId: access.tenantId, membershipId: access.context.membershipId, day: new Date().toISOString().slice(0, 10) })}${companyKey}`;
  if (Date.now() < unavailableUntil) return { payload: await compute(access), snapshot: "live" };

  let row: SnapshotRow | undefined;
  try {
    const [rows] = await tenantTx(access, [
      sqlClient`
        select s.tenant_id, s.scope_key, s.payload, s.refreshed_at, d.dirty_at
        from dash_snapshot s
        left join dash_dirty d on d.tenant_id = s.tenant_id and d.dashboard = s.dashboard
        where s.tenant_id = ${access.tenantId} and s.dashboard = ${dashboard} and s.scope_key = ${scopeKey}
        limit 1
      `,
    ]);
    row = (rows as SnapshotRow[])[0];
  } catch (error) {
    if (!isMissingRelation(error)) throw error;
    unavailableUntil = Date.now() + UNAVAILABLE_RETRY_MS;
    return { payload: await compute(access), snapshot: "live" };
  }

  const decision = decideSnapshot(row, { tenantId: access.tenantId, scopeKey }, Date.now(), maxAgeSeconds(process.env.DASH_SNAPSHOT_MAX_AGE_SECONDS));
  if (decision === "missing" || !row || hasFailedSource(row.payload)) {
    const payload = await compute(access);
    await store(access, dashboard, scopeKey, payload);
    return { payload, snapshot: "live" };
  }
  if (decision === "stale") {
    const flightKey = `${access.tenantId}:${dashboard}:${scopeKey}`;
    if (!refreshing.has(flightKey)) {
      refreshing.add(flightKey);
      after(async () => {
        try {
          await store(access, dashboard, scopeKey, await compute(access));
        } catch (error) {
          console.error(JSON.stringify({ event: "dash_snapshot_refresh_failed", dashboard, code: (error as { code?: string })?.code ?? "UNKNOWN" }));
        } finally {
          refreshing.delete(flightKey);
        }
      });
    }
  }
  return { payload: row.payload as T, snapshot: decision };
}

/** Internal job: debounced prune of dirty tenants (see dash_refresh_dirty in migration 0044). */
export async function refreshDirtyDashboards(debounceSeconds: number): Promise<number> {
  const rows = (await sqlClient`select dash_refresh_dirty(make_interval(secs => ${debounceSeconds})) as processed`) as Array<{ processed: number }>;
  return Number(rows[0]?.processed ?? 0);
}
