import { executeActionSchema, executeHrmsAction } from "@/server/ai/nucleus/hrms-actions";
import { requireAccess, uuidOrNull } from "@/server/platform/access";
import { fail, HttpError, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/ai/nucleus/actions
 *
 * Runs one assistant action the person confirmed on the draft card (execute_hrms_action). The action must be one the
 * caller's own permissions allow; the owning /api/v1 handler then runs with the caller's session and the request's
 * Idempotency-Key, so its validation, RBAC, idempotency and audit apply unchanged. The handler's response is returned
 * as-is.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const parsed = executeActionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Send { action, values } for a confirmed assistant action." });
    }
    return await executeHrmsAction(access, request, parsed.data, { requestId: uuidOrNull(requestId) ?? undefined });
  } catch (error) {
    return fail(error, requestId);
  }
}
