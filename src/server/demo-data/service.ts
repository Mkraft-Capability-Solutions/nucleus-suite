import "server-only";
import { enqueueKnowledgeSync } from "@/server/jobs/enqueue";

import { Pool } from "pg";
import { z } from "zod";
import type { PlatformAdmin } from "@/server/platform-admin/access";
import { purgeBlockedReason } from "@/server/platform-control/policy";
import { HttpError, requireIdempotencyKey } from "@/server/platform/http";
import { type Db, one } from "./db";
import { recentBatches, runDemoData, type TxRunner } from "./engine";
import { demoOptionsSchema, type DemoOptions } from "./options";
import type { DemoReport } from "./report";

/** Ceiling for one API-driven seed: larger runs go through the CLI (scripts/demo/demo-data.ts). */
export const API_MAX_HEADCOUNT = 300;
export const BATCH_LIST_LIMIT = 25;

let pool: Pool | null = null;
function database(): Pool {
  const url = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
  if (!url) throw new HttpError({ status: 503, code: "SERVICE_UNAVAILABLE", message: "Database is not configured." });
  pool ??= new Pool({ connectionString: url, max: 2 });
  return pool;
}

function txRunner(admin: PlatformAdmin): TxRunner {
  return async (work, commit) => {
    const client = await database().connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.user_id', $1, true), set_config('app.platform_admin', 'true', true)", [admin.userId ?? ""]);
      const value = await work(client);
      await client.query(commit ? "commit" : "rollback");
      return value;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  };
}

/** Audit label: the break-glass account has no application identity, only its operator id. */
const actorLabel = (admin: PlatformAdmin) => admin.email ?? `${admin.kind}:${admin.actorRef}`;

/**
 * A hard purge (clean-transactional) destroys business data. A super admin may run it only on an archived company,
 * and never across all companies; the typed confirmation is enforced by the options schema.
 */
async function assertPurgeAllowed(db: Db, admin: PlatformAdmin, options: DemoOptions) {
  if (options.mode !== "clean-transactional" || admin.kind === "platform_admin") return;
  if (options.scope.kind === "all") {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "Only the platform administrator can purge every company at once." });
  }
  const tenant = await one<{ status: string }>(db, "select status from tenants where slug = $1", [options.scope.tenantSlug]);
  if (purgeBlockedReason(admin.kind, tenant?.status ?? null)) {
    throw new HttpError({ status: 409, code: "TENANT_NOT_ARCHIVED", message: "Archive the company before purging its data." });
  }
}

export function parseOptions(raw: unknown, dryRun: boolean): DemoOptions {
  const body = raw && typeof raw === "object" ? { ...(raw as Record<string, unknown>), dryRun } : raw;
  const parsed = demoOptionsSchema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "Demo data options are invalid.", details: parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })) });
  }
  if (parsed.data.mode === "seed" && parsed.data.headcount > API_MAX_HEADCOUNT) {
    throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "This headcount is too large for one request; use the CLI.", details: [{ field: "headcount", issue: "too_large" }] });
  }
  return parsed.data;
}

function engineError(error: unknown): never {
  if (error instanceof HttpError) throw error;
  const message = error instanceof Error ? error.message : String(error);
  if (/not found|does not belong|no active legal entity|no location|is not in/i.test(message)) throw new HttpError({ status: 404, code: "NOT_FOUND", message });
  throw error;
}

export async function previewDemoData(admin: PlatformAdmin, raw: unknown): Promise<DemoReport> {
  const options = parseOptions(raw, true);
  return runDemoData({ tx: txRunner(admin), options, actor: { userId: admin.userId, label: actorLabel(admin) } }).catch(engineError);
}

const idempotencyKey = z.string().min(8).max(200);

export async function runDemoDataRequest(admin: PlatformAdmin, raw: unknown, headers: Headers): Promise<{ report: DemoReport; replayed: boolean }> {
  const key = idempotencyKey.safeParse(requireIdempotencyKey(headers));
  if (!key.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The Idempotency-Key header is invalid." });
  const options = parseOptions(raw, false);
  const db: Db = database();
  await assertPurgeAllowed(db, admin, options);
  const prior = await one<{ after: DemoReport }>(db, `select after from audit_events where entity_type = 'demo_data_batch' and after->>'idempotencyKey' = $1 order by created_at desc limit 1`, [key.data]);
  if (prior) return { report: prior.after, replayed: true };
  const report = await runDemoData({ tx: txRunner(admin), options, actor: { userId: admin.userId, label: actorLabel(admin) }, auditExtra: { idempotencyKey: key.data } }).catch(engineError);
  const tenantRows = await db.query<{ id: string }>(`select id::text as id from tenants where status = 'active' and ($1::text is null or slug = $1)`, [options.scope.kind === "all" ? null : options.scope.tenantSlug]).then((r) => r.rows).catch(() => []);
  for (const tenant of tenantRows) await enqueueKnowledgeSync(tenant.id, "demo_data_changed");
  return { report, replayed: false };
}

export async function listDemoBatches(): Promise<DemoReport[]> {
  return recentBatches(database(), BATCH_LIST_LIMIT);
}
