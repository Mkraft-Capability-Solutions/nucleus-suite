import { requireAccess } from "@/server/platform/access";
import { fail, ok, requestIdFrom } from "@/server/platform/http";
import { applyMobilityDirectly } from "@/server/modules/career-movements/mobility-apply";

export const dynamic = "force-dynamic";

/**
 * POST /api/v1/mobility-register/apply - group leadership applies a move outright.
 * Same body as a mobility request. The request is recorded as completed and the move
 * is made: a career stint in the target company and, once in force, the employee's
 * role, department, location and legal entity.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const result = await applyMobilityDirectly(access, await request.json().catch(() => null), requestId);
    return ok({ type: "mobility", id: result.id, version: 1, attributes: result, requestId, self: "/api/v1/mobility-register" });
  } catch (error) {
    return fail(error, requestId);
  }
}
