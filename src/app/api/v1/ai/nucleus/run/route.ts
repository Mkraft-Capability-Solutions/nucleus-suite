import { startRun } from "@/server/ai/service";
import { enforce, requireAccess } from "@/server/platform/access";
import { fail, ok, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/ai/nucleus/run
 *
 * Opens the transcript run for a voice session that was pre-warmed (minted ahead of "Hey Nucleus" without a run),
 * at the moment the session is actually used. Same rule as the session route: a caller who may not open a run
 * still gets the conversation, with `runId: null` and `transcriptRecorded: false`. The browser calls it once per
 * session and never retries it, so a duplicate run cannot be created by a retry.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    enforce(access.context, "employee.read", { tenantId: access.tenantId });
    const runId = await startRun(access, { workflowCode: "nucleus-live" }).then((created) => created.id, () => null);
    return ok({
      type: "nucleus-run",
      id: runId ?? requestId,
      version: 1,
      attributes: { runId, transcriptRecorded: runId !== null },
      requestId,
      self: "/api/v1/ai/nucleus/run",
    });
  } catch (error) {
    return fail(error, requestId);
  }
}
