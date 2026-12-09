import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";
import { runReportSchema } from "@/lib/reports/types";
import { runReport } from "@/server/modules/reports/service";

export const dynamic = "force-dynamic";

/** POST /api/v1/reports/{id}/run : run a report with filters and return one page of rows (logged to run history). */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const { id } = await params;
    const parsed = runReportSchema.safeParse(await request.json().catch(() => ({})));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "Check the report filters.", details: parsed.error.issues.map((issue) => ({ field: issue.path.map(String).join("."), issue: issue.message })) });
    }
    const result = await runReport(access, id, parsed.data, requestId);
    return ok({ type: "report-run", id, version: 1, attributes: result, requestId, self: `/api/v1/reports/${id}/run` });
  } catch (error) {
    return fail(error, requestId);
  }
}
