import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";
import { favouriteSchema } from "@/lib/reports/types";
import { toggleFavourite } from "@/server/modules/reports/service";

export const dynamic = "force-dynamic";

/** PUT /api/v1/reports/favourites : set or clear the caller's favourite flag on a report (idempotent). */
export async function PUT(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const parsed = favouriteSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "Choose a report.", details: parsed.error.issues.map((issue) => ({ field: issue.path.map(String).join("."), issue: issue.message })) });
    await toggleFavourite(access, parsed.data.reportId, parsed.data.favourite);
    return ok({ type: "report-favourite", id: parsed.data.reportId, version: 1, attributes: { favourite: parsed.data.favourite }, requestId, self: "/api/v1/reports/favourites" });
  } catch (error) {
    return fail(error, requestId);
  }
}
