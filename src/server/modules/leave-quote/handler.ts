import "server-only";

import { NextResponse } from "next/server";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";
import { employeeOrSelf } from "@/server/platform/query-defaults";
import { leaveQuoteQuerySchema, upcomingHolidaysQuerySchema } from "./schema";
import { quoteLeave, upcomingHolidays } from "./service";

/** GET /api/v1/leave/quote: what a leave request would charge; `employeeId` defaults to the caller. */
export async function handleLeaveQuote(request: Request): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = new URL(request.url).searchParams;
    const parsed = leaveQuoteQuerySchema.safeParse({
      employeeId: employeeOrSelf(access, params.get("employeeId")) ?? "",
      leaveType: params.get("leaveType") ?? "",
      startsOn: params.get("startsOn") ?? "",
      endsOn: params.get("endsOn") ?? "",
      halfDaySession: params.get("halfDaySession") || undefined,
      days: params.get("days") || undefined,
    });
    if (!parsed.success) {
      throw new HttpError({
        status: 400,
        code: "BAD_REQUEST",
        message: "The leave quote needs an employee, a leave type and valid dates.",
        details: parsed.error.issues.map((issue) => ({ field: String(issue.path[0] ?? ""), issue: issue.code })),
      });
    }
    const data = await quoteLeave(access, parsed.data);
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** GET /api/v1/leave/quote/holidays: the next holidays at the employee's location; `employeeId` defaults to the caller. */
export async function handleUpcomingHolidays(request: Request): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = new URL(request.url).searchParams;
    const parsed = upcomingHolidaysQuerySchema.safeParse({
      employeeId: employeeOrSelf(access, params.get("employeeId")) ?? "",
      from: params.get("from") ?? "",
    });
    if (!parsed.success) {
      throw new HttpError({
        status: 400,
        code: "BAD_REQUEST",
        message: "Upcoming holidays need an employee and a start date.",
        details: parsed.error.issues.map((issue) => ({ field: String(issue.path[0] ?? ""), issue: issue.code })),
      });
    }
    const data = await upcomingHolidays(access, parsed.data);
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
