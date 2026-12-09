import { userErrorMessage } from "@/lib/errors/user-message";
/** Typed client for the workflow engine inbox (`/api/v1/workflow-tasks`). Errors carry the RFC 9457 `messageKey` when present. */

export const WORKFLOW_API = {
  tasks: "/api/v1/workflow-tasks",
  decision: (taskId: string) => `/api/v1/workflow-tasks/${encodeURIComponent(taskId)}/decision`,
} as const;

export type InboxTask = {
  taskId: string;
  instanceId: string;
  code: string;
  processName: string;
  stepKey: string;
  stepName: string;
  kind: string;
  subjectType: string;
  subjectId: string;
  dueAt: string | null;
  actingFor: string | null;
  createdAt: string;
  version: number;
};

export type Decision = "approve" | "reject" | "complete";
export type ClientError = { message: string; messageKey: string | null };
export type Result<T> = { ok: true; data: T; error?: undefined } | { ok: false; data?: undefined; error: ClientError };

function errorOf(payload: unknown, status: number): ClientError {
  const body = (payload && typeof payload === "object" ? payload : {}) as { error?: { message?: unknown; details?: Array<{ messageKey?: unknown }> } };
  const message = userErrorMessage({ status });
  const key = body.error?.details?.find((detail) => typeof detail.messageKey === "string")?.messageKey;
  return { message, messageKey: typeof key === "string" ? key : null };
}

export async function listInbox(fallback: string): Promise<Result<{ items: InboxTask[]; total: number }>> {
  try {
    const response = await fetch(WORKFLOW_API.tasks, { credentials: "same-origin", cache: "no-store", headers: { Accept: "application/json" } });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, error: errorOf(payload, response.status) };
    const body = payload as { data?: InboxTask[]; meta?: { total?: number } };
    return { ok: true, data: { items: Array.isArray(body.data) ? body.data : [], total: Number(body.meta?.total ?? 0) } };
  } catch {
    return { ok: false, error: { message: fallback, messageKey: null } };
  }
}

export async function decide(task: InboxTask, decision: Decision, comment: string, idempotencyKey: string, fallback: string): Promise<Result<{ state: string }>> {
  try {
    const response = await fetch(WORKFLOW_API.decision(task.taskId), {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: { Accept: "application/json", "Content-Type": "application/json", "Idempotency-Key": idempotencyKey, "If-Match": `"${task.version}"` },
      body: JSON.stringify({ decision, ...(comment.trim() ? { comment: comment.trim() } : {}) }),
    });
    const payload: unknown = await response.json().catch(() => null);
    if (!response.ok) return { ok: false, error: errorOf(payload, response.status) };
    const data = (payload as { data?: { state?: string } }).data;
    return { ok: true, data: { state: String(data?.state ?? "") } };
  } catch {
    return { ok: false, error: { message: fallback, messageKey: null } };
  }
}

/** SLA badge tone from the due time and a clock (injectable for tests). */
export function slaTone(dueAt: string | null, now: number = Date.now()): "none" | "ok" | "soon" | "overdue" {
  if (!dueAt) return "none";
  const due = Date.parse(dueAt);
  if (Number.isNaN(due)) return "none";
  if (due <= now) return "overdue";
  return due - now <= SOON_WINDOW_MS ? "soon" : "ok";
}

/** A task due within this window is flagged as due soon. */
export const SOON_WINDOW_MS = 4 * 60 * 60 * 1000;
