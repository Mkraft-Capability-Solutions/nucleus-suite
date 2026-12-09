import { z } from "zod";
import { getSimulation } from "@/server/payroll/simulator";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** GET: one simulation with per-employee gross-to-net, employer cost, take-home and wage-floor views. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const parsed = z.guid().safeParse((await context.params).id);
    if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Invalid simulation reference." });
    const item = await getSimulation(access, parsed.data);
    return ok({ type: "salary_structure_simulation", id: item.id, version: 1, attributes: item, requestId, self: `/api/v1/payroll/structure-simulations/${item.id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
