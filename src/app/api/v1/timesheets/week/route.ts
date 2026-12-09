import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, rejectCrossOrigin, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { saveWeekSchema, weekQuerySchema } from "@/lib/validations/timesheets";
import { getTimesheetWeek, saveTimesheetWeek } from "@/server/modules/timesheets/service";
import { currentWeekMonday } from "@/server/platform/query-defaults";

export const dynamic = "force-dynamic";

const SELF = "/api/v1/timesheets/week";

function invalid(issues: ReadonlyArray<{ path: PropertyKey[]; message: string }>, message: string): HttpError {
  return new HttpError({ status: 400, code: "VALIDATION_FAILED", message, details: issues.map((issue) => ({ field: issue.path.map(String).join("."), issue: issue.message })) });
}

/**
 * GET ?weekStart=YYYY-MM-DD (a Monday)&view=mine|team[&status=] — the caller's week grid, bookable projects, task
 * suggestions and recent weeks (mine), or the week of everyone in the caller's approval scope (team).
 */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = new URL(request.url).searchParams;
    const parsed = weekQuerySchema.safeParse({ weekStart: params.get("weekStart") ?? currentWeekMonday(), view: params.get("view") ?? undefined, status: params.get("status") ?? undefined });
    if (!parsed.success) throw invalid(parsed.error.issues, "Choose a week that starts on a Monday.");
    const week = await getTimesheetWeek(access, parsed.data);
    return ok({ type: "timesheet-week", id: `${parsed.data.view}:${parsed.data.weekStart}`, version: 1, attributes: week, requestId, self: SELF });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** POST saves the caller's week grid as drafts, and with `submit: true` sends it for approval (Idempotency-Key required). */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const key = requireIdempotencyKey(request.headers);
    const parsed = saveWeekSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw invalid(parsed.error.issues, "Check the highlighted hours.");
    const week = await saveTimesheetWeek(access, parsed.data, key);
    return ok({ type: "timesheet-week", id: `mine:${parsed.data.weekStart}`, version: 1, attributes: week, requestId, self: SELF });
  } catch (error) {
    return fail(error, requestId);
  }
}
