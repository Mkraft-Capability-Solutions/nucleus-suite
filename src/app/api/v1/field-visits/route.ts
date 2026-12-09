import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, rejectCrossOrigin, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { checkInSchema, visitListSchema } from "@/lib/validations/field-visits";
import { checkInVisit, listFieldVisits } from "@/server/modules/field-visits/service";

export const dynamic = "force-dynamic";

const SELF = "/api/v1/field-visits";

/** GET ?date=YYYY-MM-DD&view=mine|team — the caller's day log, or the field team's day (team / organisation scope). */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = new URL(request.url).searchParams;
    const parsed = visitListSchema.safeParse({ date: params.get("date") ?? undefined, view: params.get("view") ?? undefined });
    if (!parsed.success) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "Choose a valid date.", details: parsed.error.issues.map((issue) => ({ field: issue.path.map(String).join("."), issue: issue.message })) });
    const day = await listFieldVisits(access, parsed.data);
    return ok({ type: "field-visit-day", id: `${day.view}:${day.date}`, version: 1, attributes: day, requestId, self: SELF });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** POST checks the caller in at a client site with the device location (Idempotency-Key required). */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const key = requireIdempotencyKey(request.headers);
    const parsed = checkInSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: parsed.error.issues[0]?.message ?? "Check the highlighted fields.", details: parsed.error.issues.map((issue) => ({ field: issue.path.map(String).join("."), issue: issue.message })) });
    const visit = await checkInVisit(access, parsed.data, key, requestId);
    return ok({ type: "field-visit", id: String(visit.id), version: Number(visit.version), attributes: visit, requestId, self: `${SELF}/${String(visit.id)}` });
  } catch (error) {
    return fail(error, requestId);
  }
}
