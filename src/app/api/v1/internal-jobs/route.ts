import { requireAccess } from "@/server/platform/access";
import { fail, ok, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";
import { postingCommandSchema } from "@/server/modules/internal-mobility/ijp-rules";
import { commandPosting, loadInternalJobBoard } from "@/server/modules/internal-mobility/ijp-service";
import { idempotentWrite, parseBody } from "@/server/workflows/idempotent-write";

export const dynamic = "force-dynamic";

/** Top-level request contract for POST, re-exported from the module. */
export { postingCommandSchema };

const SELF = "/api/v1/internal-jobs";

/**
 * GET /api/v1/internal-jobs - the internal job board for the caller: open internal postings with the caller's own
 * eligibility verdict, the applications in the caller's scope (own, reports', or all for recruiters) with per-row
 * action gates, and - for recruiters - the approved requisitions that can be posted internally.
 */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const board = await loadInternalJobBoard(access);
    return ok({ type: "internal-job-board", id: "internal-job-board", version: 1, attributes: board, requestId, self: SELF });
  } catch (error) {
    return fail(error, requestId);
  }
}

/**
 * POST /api/v1/internal-jobs - open (or re-open with new terms) or close an internal posting on an approved
 * requisition. `talent.mobility.write`, Idempotency-Key required, audited, outbox event emitted.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const input = parseBody(postingCommandSchema, await request.json().catch(() => null));
    const result = await idempotentWrite(access, request.headers, "talent.internal_job.posting", input, () => commandPosting(access, input, requestId));
    return ok({ type: "internal-job", id: result.id, version: 1, attributes: result, requestId, self: SELF });
  } catch (error) {
    return fail(error, requestId);
  }
}
