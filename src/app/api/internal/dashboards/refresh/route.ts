import { NextResponse } from "next/server";
import { isAuthorizedCron } from "@/server/jobs/worker";
import { refreshDirtyDashboards } from "@/server/dashboards/snapshot";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

/** Debounce window for dirty marks (env DASH_SNAPSHOT_DEBOUNCE_SECONDS); see ADR NEW_0014. */
const DEFAULT_DEBOUNCE_SECONDS = 5;

/**
 * Internal job: debounced refresher for dashboard read models. Authenticated with CRON_SECRET
 * (fail-closed when unset). Drops snapshots older than their tenant's dirty mark; the next read
 * recomputes each slice under that caller's own access.
 */
export async function POST(request: Request) {
  if (!isAuthorizedCron(request.headers, process.env.CRON_SECRET ?? "")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  const raw = Number(process.env.DASH_SNAPSHOT_DEBOUNCE_SECONDS);
  const debounce = Number.isFinite(raw) && raw >= 0 ? raw : DEFAULT_DEBOUNCE_SECONDS;
  const processed = await refreshDirtyDashboards(debounce);
  return NextResponse.json({ data: { type: "dashboard-refresh", processed } }, { headers: { "cache-control": "no-store" } });
}

export async function GET(request: Request) {
  return POST(request);
}
