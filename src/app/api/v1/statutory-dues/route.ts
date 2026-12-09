import { requireAccess } from "@/server/platform/access";
import { fail, ok, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";
import { recordChallanSchema } from "@/server/modules/statutory-dues/dues-rules";
import { loadStatutoryDues, recordChallan } from "@/server/modules/statutory-dues/dues-service";
import { idempotentWrite, parseBody } from "@/server/workflows/idempotent-write";

export const dynamic = "force-dynamic";

/** Top-level request contract for POST, re-exported from the module. */
export { recordChallanSchema };

const SELF = "/api/v1/statutory-dues";

/**
 * GET /api/v1/statutory-dues?period=YYYY-MM - per-period statutory liability (TDS, PF, ESI, PT, LWF) by legal entity
 * and state, summed from the payroll run lines, with the obligation-calendar due date, the recorded challan and the
 * derived status (pending / filed / late). `compliance.filing.read`.
 */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const period = new URL(request.url).searchParams.get("period");
    const view = await loadStatutoryDues(access, period && period.length > 0 ? period : null);
    return ok({ type: "statutory-dues", id: view.period ?? "none", version: 1, attributes: view, requestId, self: SELF });
  } catch (error) {
    return fail(error, requestId);
  }
}

/**
 * POST /api/v1/statutory-dues - capture (or correct) the challan for one due: reference, paid-on date and amount
 * paid. `compliance.filing.approve`, Idempotency-Key required, audited with the prior values, outbox event emitted.
 * Nothing is transmitted to an authority.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const input = parseBody(recordChallanSchema, await request.json().catch(() => null));
    const result = await idempotentWrite(access, request.headers, "compliance.statutory_challan", input, () => recordChallan(access, input, requestId));
    return ok({ type: "statutory-challan", id: result.id, version: 1, attributes: result, requestId, self: SELF });
  } catch (error) {
    return fail(error, requestId);
  }
}
