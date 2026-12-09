import { z } from "zod";
import { VISIT_ACTIONS } from "@/lib/field-visits/visits";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, rejectCrossOrigin, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { transitionVisit } from "@/server/modules/field-visits/service";

export const dynamic = "force-dynamic";

const paramsSchema = z.object({ id: z.guid(), action: z.enum(VISIT_ACTIONS) });

/**
 * POST /api/v1/field-visits/:id/check-out | cancel (own visit, workforce.field write scope) and verify | flag
 * (reviewer, approve scope, never one's own visit). Body carries the visit `version`; Idempotency-Key required.
 */
export async function POST(request: Request, context: { params: Promise<{ id: string; action: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const parsed = paramsSchema.safeParse(await context.params);
    if (!parsed.success) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "This action is not available." });
    const key = requireIdempotencyKey(request.headers);
    const visit = await transitionVisit(access, parsed.data.id, parsed.data.action, await request.json().catch(() => null), key, requestId);
    return ok({ type: "field-visit", id: String(visit.id), version: Number(visit.version), attributes: visit, requestId, self: `/api/v1/field-visits/${parsed.data.id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
