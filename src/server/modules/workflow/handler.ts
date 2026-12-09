import "server-only";

import { z } from "zod";
import { NextResponse } from "next/server";
import { enforce, requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, parsePagination, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { issueDetails, runIdempotent } from "@/server/leave/idempotent-write";
import { CATALOG_CODES } from "./catalog";
import { listDeadLetters, replayDeadLetter } from "./consumers";
import { reconcileLeave, runLeaveBackfill } from "./leave-migration";
import { decideTaskSchema, setModeSchema } from "./schema";
import { cancelInstance, decideTask, getInstanceDetail, listMyTasks, seedCatalog, setEngineMode, WORKFLOW_ADMIN_PERMISSION } from "./service";

/** Thin HTTP layer for the workflow engine (handler -> service -> repository). */

const uuid = z.guid();
const noStore = (requestId: string) => ({ "cache-control": "no-store", "x-request-id": requestId });

function parseId(id: string): string {
  if (!uuid.safeParse(id).success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Invalid record reference." });
  return id;
}

function optionalIfMatch(headers: Headers): number | undefined {
  const raw = headers.get("if-match")?.trim();
  if (!raw) return undefined;
  const version = Number(raw.replace(/^W\//, "").replace(/^"|"$/g, ""));
  if (!Number.isInteger(version) || version < 1) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The If-Match version is invalid." });
  return version;
}

export async function handleListTasks(request: Request): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const { page, pageSize } = parsePagination(new URL(request.url).searchParams);
    const result = await listMyTasks(access, { page, pageSize });
    return NextResponse.json({ data: result.items, meta: { requestId, total: result.total, page, pageSize } }, { headers: noStore(requestId) });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function handleDecideTask(request: Request, taskId: string): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const id = parseId(taskId);
    const key = requireIdempotencyKey(request.headers);
    const parsed = decideTaskSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "The decision is invalid.", details: issueDetails(parsed.error.issues) });
    const expectedVersion = optionalIfMatch(request.headers) ?? parsed.data.expectedVersion;
    const outcome = await runIdempotent(access, "workflow.task.decide", key, { id, ...parsed.data }, async () => {
      const result = await decideTask(access, { taskId: id, decision: parsed.data.decision, comment: parsed.data.comment, expectedVersion, requestId, data: parsed.data.data });
      return { ...result, id: result.taskId };
    });
    const version = "version" in outcome.attributes ? outcome.attributes.version : 1;
    return ok({ type: "workflow-task-decision", id, version, attributes: outcome.attributes, requestId, self: `/api/v1/workflow-tasks/${id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function handleGetInstance(request: Request, instanceId: string): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const detail = await getInstanceDetail(access, parseId(instanceId));
    const response = ok({ type: "workflow-instance", id: detail.instance.id, version: detail.instance.version, attributes: detail, requestId, self: `/api/v1/workflow-instances/${detail.instance.id}` });
    response.headers.set("etag", `"${detail.instance.version}"`);
    return response;
  } catch (error) {
    return fail(error, requestId);
  }
}

const cancelSchema = z.object({ reason: z.string().trim().min(3).max(500) });

export async function handleCancelInstance(request: Request, instanceId: string): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const id = parseId(instanceId);
    const key = requireIdempotencyKey(request.headers);
    const parsed = cancelSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "A cancellation reason is required.", details: issueDetails(parsed.error.issues) });
    const outcome = await runIdempotent(access, "workflow.instance.cancel", key, { id, ...parsed.data }, async () => {
      const result = await cancelInstance(access, id, parsed.data.reason, requestId);
      return { ...result, id: result.instanceId };
    });
    return ok({ type: "workflow-instance", id, version: 1, attributes: outcome.attributes, requestId, self: `/api/v1/workflow-instances/${id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}

const adminSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("seed") }),
  z.object({ action: z.literal("set_mode"), code: z.enum(CATALOG_CODES), mode: setModeSchema.shape.mode }),
  z.object({ action: z.literal("backfill_leave") }),
  z.object({ action: z.literal("replay_dead_letter"), receiptId: z.guid() }),
]);

/** GET: engine health for administrators (leave reconciliation + dead letters). POST: admin actions. */
export async function handleEngineAdmin(request: Request): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    enforce(access.context, WORKFLOW_ADMIN_PERMISSION, { tenantId: access.tenantId });
    if (request.method === "GET") {
      const [reconciliation, deadLetters] = await Promise.all([reconcileLeave(access), listDeadLetters(access)]);
      return NextResponse.json({ data: { reconciliation, deadLetters }, meta: { requestId } }, { headers: noStore(requestId) });
    }
    requireIdempotencyKey(request.headers);
    const parsed = adminSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "The engine action is invalid.", details: issueDetails(parsed.error.issues) });
    const body = parsed.data;
    let result: Record<string, unknown>;
    switch (body.action) {
      case "seed":
        result = { ...(await seedCatalog(access, requestId)) };
        break;
      case "set_mode":
        result = await setEngineMode(access, body.code, body.mode, requestId);
        break;
      case "backfill_leave":
        result = await runLeaveBackfill(access);
        break;
      case "replay_dead_letter":
        result = await replayDeadLetter(access, body.receiptId);
        break;
      default: {
        const exhaustive: never = body;
        throw new HttpError({ status: 400, code: "BAD_REQUEST", message: `Unknown action ${String(exhaustive)}.` });
      }
    }
    return ok({ type: "workflow-engine-action", id: body.action, version: 1, attributes: result, requestId, self: "/api/v1/workflows/engine" });
  } catch (error) {
    return fail(error, requestId);
  }
}
