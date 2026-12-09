import "server-only";

import { sqlClient } from "@/lib/db";
import { errorText, logEvent } from "@/server/ai/nucleus/knowledge-sync";

export const KNOWLEDGE_SYNC_TASK = "knowledge.sync";

export type KnowledgeSyncReason = "company_created" | "master_data_generated" | "demo_data_changed" | "module_settings_changed";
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
