import { z } from "zod";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, rejectCrossOrigin, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { applicationActionSchema } from "@/server/modules/internal-mobility/ijp-rules";
import { actOnApplication } from "@/server/modules/internal-mobility/ijp-service";
import { idempotentWrite, parseBody } from "@/server/workflows/idempotent-write";

export const dynamic = "force-dynamic";

/** Top-level request contract, re-exported from the module. */
export { applicationActionSchema };

const idSchema = z.guid();

/**
 * POST /api/v1/internal-jobs/applications/:id - one transition of an internal application:
 * `acknowledge` (current manager), `advance` / `decline` / `handoff` (recruiter), `withdraw` (applicant).
 * `handoff` creates and submits a mobility request in the existing transfer workflow. The body carries the
 * application `version` (optimistic concurrency); Idempotency-Key required.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const { id } = await params;
    if (!idSchema.safeParse(id).success) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
    const input = parseBody(applicationActionSchema, await request.json().catch(() => null));
    const key = requireIdempotencyKey(request.headers);
    const result = await idempotentWrite(access, request.headers, `talent.internal_application.${input.action}`, { id, ...input }, () => actOnApplication(access, id, input, key, requestId));
    return ok({ type: "internal-application", id: result.id, version: 1, attributes: result, requestId, self: `/api/v1/internal-jobs/applications/${result.id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
