import { requireAccess } from "@/server/platform/access";
import { fail, ok, requestIdFrom } from "@/server/platform/http";
import { clampMonths, leaveReport } from "@/server/modules/leave-ops/report";

export const dynamic = "force-dynamic";

/** Leave report: days per month by status and approved days per leave type, scoped to what the caller may see. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const months = clampMonths(Number(new URL(request.url).searchParams.get("months")));
    const report = await leaveReport(access, { months });
    return ok({ type: "leave-report", id: `${report.from}:${report.to}`, version: 1, attributes: report, requestId, self: `/api/v1/leave/report?months=${months}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
