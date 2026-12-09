import "server-only";

import { sqlClient } from "@/lib/db";
import { errorText, logEvent } from "@/server/ai/nucleus/knowledge-sync";

export const KNOWLEDGE_SYNC_TASK = "knowledge.sync";

export type KnowledgeSyncReason = "company_created" | "master_data_generated" | "demo_data_changed" | "module_settings_changed" | "structure_changed" | "daily_refresh";
type Enqueue = (tenantId: string, reason: KnowledgeSyncReason) => Promise<void>;

/** Inserts one pending task per tenant; a pending task already covers the change, so a second one is skipped (dedup). */
const insertTask: Enqueue = async (tenantId, reason) => {
  await sqlClient.transaction([
    sqlClient`select set_config('app.tenant_id', ${tenantId}, true)`,
    sqlClient`select set_config('app.platform_admin', 'true', true)`,
    sqlClient`
      insert into scheduled_tasks (tenant_id, task_type, payload, available_at, max_attempts)
      select ${tenantId}, ${KNOWLEDGE_SYNC_TASK}, ${JSON.stringify({ reason })}::jsonb, now(), 8
      where not exists (select 1 from scheduled_tasks where tenant_id = ${tenantId} and task_type = ${KNOWLEDGE_SYNC_TASK} and status = 'pending')
    `,
  ]);
};

/** One refresh per tenant per day: skipped when a refresh for the tenant was already queued or run today (UTC). */
const insertDailyTask: Enqueue = async (tenantId, reason) => {
  await sqlClient.transaction([
    sqlClient`select set_config('app.tenant_id', ${tenantId}, true)`,
    sqlClient`select set_config('app.platform_admin', 'true', true)`,
    sqlClient`
      insert into scheduled_tasks (tenant_id, task_type, payload, available_at, max_attempts)
      select ${tenantId}, ${KNOWLEDGE_SYNC_TASK}, ${JSON.stringify({ reason })}::jsonb, now(), 8
      where not exists (select 1 from scheduled_tasks where tenant_id = ${tenantId} and task_type = ${KNOWLEDGE_SYNC_TASK}
                          and (status = 'pending' or created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'))
    `,
  ]);
};

/**
 * Queues the daily knowledge refresh for every tenant, so the assistant learns structure edits (companies,
 * departments, cost centres, custom fields), policy changes and newly shipped tools and reports within a day even
 * when no screen queued a refresh. Never throws; returns how many tenants were queued without error.
 */
export async function enqueueDailyKnowledgeRefresh(tenantIds: readonly string[], enqueue: Enqueue = insertDailyTask): Promise<number> {
  let queued = 0;
  for (const tenantId of tenantIds) if (await enqueueKnowledgeSync(tenantId, "daily_refresh", enqueue)) queued += 1;
  return queued;
}

/** Queues a knowledge-base refresh for one company. Never throws: the user action must not fail because of it. */
export async function enqueueKnowledgeSync(tenantId: string, reason: KnowledgeSyncReason, enqueue: Enqueue = insertTask): Promise<boolean> {
  try {
    await enqueue(tenantId, reason);
    return true;
  } catch (error) {
    logEvent({ level: "error", event: "enqueue_failed", task: KNOWLEDGE_SYNC_TASK, tenantId, reason, error: errorText(error) });
    return false;
  }
}
