import { requireAccess } from "@/server/platform/access";
import { fail, ok, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";
import { applySchema } from "@/server/modules/internal-mobility/ijp-rules";
import { applyForInternalJob } from "@/server/modules/internal-mobility/ijp-service";
import { idempotentWrite, parseBody } from "@/server/workflows/idempotent-write";

export const dynamic = "force-dynamic";

/** Top-level request contract, re-exported from the module. */
export { applySchema };

/**
 * POST /api/v1/internal-jobs/applications - an employee applies for an open internal job. Eligibility (active,
 * posting window, tenure, last rating, not the hiring manager) is evaluated on the server; one application per
 * employee per requisition. The current manager is notified through the outbox event.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const input = parseBody(applySchema, await request.json().catch(() => null));
    const result = await idempotentWrite(access, request.headers, "talent.internal_application.submit", input, () => applyForInternalJob(access, input, requestId));
    return ok({ type: "internal-application", id: result.id, version: 1, attributes: result, requestId, self: `/api/v1/internal-jobs/applications/${result.id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
