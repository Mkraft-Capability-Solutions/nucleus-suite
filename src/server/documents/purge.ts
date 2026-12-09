import "server-only";

import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";
import { deleteVersionFile, fileStore } from "@/server/storage";
import type { FileStore } from "@/server/storage";

/** Upper bound of versions handled per run; the next scheduled run continues where this one stopped. */
export const PURGE_BATCH_SIZE = 100;

export type PendingObject = { versionId: string; objectKey: string };

/** Persistence port: tenant-scoped, so the purge logic can be tested without a database. */
export interface PurgeRepository {
  /** Marks expired versions (past the retention window) as purged and queues their objects; returns how many. */
  markExpired(retentionDays: number, limit: number): Promise<number>;
  /** Versions whose object still has to be deleted (purged by a user, by expiry, or after a failed delete). */
  pendingObjects(limit: number): Promise<PendingObject[]>;
  /** Clears the marker after a successful delete, or records the failure so the next run retries. */
  settle(versionId: string, outcome: { deleted: true } | { deleted: false; reason: string }): Promise<void>;
}

export type PurgeResult = { expired: number; deleted: number; failed: number };

/** Idempotent: deleting an absent object is a no-op and a settled version is no longer selected. */
export async function purgeDocumentObjects(repo: PurgeRepository, store: FileStore | null, tenantId: string, opts: { retentionDays: number; batchSize?: number }): Promise<PurgeResult> {
  const limit = opts.batchSize ?? PURGE_BATCH_SIZE;
  const expired = opts.retentionDays > 0 ? await repo.markExpired(opts.retentionDays, limit) : 0;
  const result: PurgeResult = { expired, deleted: 0, failed: 0 };
  if (!store) return result;
  for (const item of await repo.pendingObjects(limit)) {
    try {
      await deleteVersionFile(store, tenantId, { object_key: item.objectKey });
      await repo.settle(item.versionId, { deleted: true });
      result.deleted += 1;
    } catch (error) {
      await repo.settle(item.versionId, { deleted: false, reason: (error as Error).name });
      result.failed += 1;
    }
  }
  return result;
}

export function sqlPurgeRepository(access: Access): PurgeRepository {
  return {
    async markExpired(retentionDays, limit) {
      const now = new Date().toISOString();
      const [rows] = await tenantTx(access, [
        sqlClient`update document_versions v set updated_at = now(),
            attributes = (v.attributes - 'content_base64' - 'object_key')
              || ${JSON.stringify({ purged_at: now, purge_reason: "expired" })}::jsonb
              || case when v.attributes ? 'object_key' then jsonb_build_object('pending_object_delete', v.attributes->'object_key') else '{}'::jsonb end
          where v.id in (
            select id from document_versions
            where tenant_id = ${access.tenantId} and not (attributes ? 'purged_at') and attributes->>'expires_at' ~ '^\\d{4}-\\d{2}-\\d{2}$'
              and (attributes->>'expires_at')::date < current_date - ${retentionDays}::int
              and (attributes ? 'object_key' or attributes ? 'content_base64')
            order by id limit ${limit})
          and v.tenant_id = ${access.tenantId}
          returning v.id`,
      ]);
      return (rows as unknown[]).length;
    },
    async pendingObjects(limit) {
      const [rows] = await tenantTx(access, [
        sqlClient`select id::text as id, attributes->>'pending_object_delete' as object_key from document_versions
          where tenant_id = ${access.tenantId} and attributes->>'pending_object_delete' is not null order by id limit ${limit}`,
      ]);
      return (rows as Array<{ id: string; object_key: string }>).map((row) => ({ versionId: row.id, objectKey: row.object_key }));
    },
    async settle(versionId, outcome) {
      if (outcome.deleted === true) {
        await tenantTx(access, [sqlClient`update document_versions set attributes = (attributes - 'pending_object_delete' - 'object_delete_error') || ${JSON.stringify({ object_deleted_at: new Date().toISOString() })}::jsonb, updated_at = now()
          where tenant_id = ${access.tenantId} and id = ${versionId}`]);
        return;
      }
      await tenantTx(access, [sqlClient`update document_versions set attributes = attributes || ${JSON.stringify({ object_delete_error: outcome.reason })}::jsonb, updated_at = now()
        where tenant_id = ${access.tenantId} and id = ${versionId}`]);
    },
  };
}

/** Retention window in days after expiry; 0 (the default) disables expiry-driven purging. */
export function expiredRetentionDays(env: Record<string, string | undefined> = process.env): number {
  const parsed = Number(env.DOCUMENT_EXPIRED_RETENTION_DAYS);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : 0;
}

export async function runDocumentPurge(access: Access): Promise<PurgeResult> {
  return purgeDocumentObjects(sqlPurgeRepository(access), fileStore(), access.tenantId, { retentionDays: expiredRetentionDays() });
}
