import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";
import { saveViewSchema } from "@/lib/reports/types";
import { saveView } from "@/server/modules/reports/service";

export const dynamic = "force-dynamic";

/** POST /api/v1/reports/views : save (or replace, by name) a filter view. Idempotent by (report, name). */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const parsed = saveViewSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "Check the view name and filters.", details: parsed.error.issues.map((issue) => ({ field: issue.path.map(String).join("."), issue: issue.message })) });
    }
    const view = await saveView(access, parsed.data);
    return ok({ type: "report-view", id: view.id, version: 1, attributes: view, requestId, self: `/api/v1/reports/views/${view.id}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
