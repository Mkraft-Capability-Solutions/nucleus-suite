import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, rejectCrossOrigin, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { decideWeekSchema } from "@/lib/validations/timesheets";
import { decideTimesheetWeek } from "@/server/modules/timesheets/service";

export const dynamic = "force-dynamic";

/**
 * POST approves, returns or rejects every submitted entry of one employee-week (workforce.timesheets.approve or
 * .team.approve; never one's own week). A reason is required to return or reject. Idempotency-Key required.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const key = requireIdempotencyKey(request.headers);
    const parsed = decideWeekSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: parsed.error.issues[0]?.message ?? "Check the decision.", details: parsed.error.issues.map((issue) => ({ field: issue.path.map(String).join("."), issue: issue.message })) });
    }
    const result = await decideTimesheetWeek(access, parsed.data, key);
    return ok({ type: "timesheet-decision", id: `${result.employeeId}:${result.weekStart}`, version: 1, attributes: result, requestId, self: "/api/v1/timesheets/week/decision" });
  } catch (error) {
    return fail(error, requestId);
  }
}
