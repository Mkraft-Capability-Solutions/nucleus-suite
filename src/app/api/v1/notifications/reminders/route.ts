import { NextResponse } from "next/server";
import { listUpcomingReminders, runRemindersNow } from "@/server/modules/engagement-broadcasts/reminders";
import { requireAccess } from "@/server/platform/access";
import { fail, ok, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Upcoming birthdays and visa expiries, scoped to what the caller may see. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const board = await listUpcomingReminders(access);
    return NextResponse.json({ data: board, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** Run today's reminders now (HR). Idempotent: nobody is notified twice. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const summary = await runRemindersNow(access);
    return ok({ type: "reminder-run", id: summary.asOf, version: 1, attributes: summary, requestId, self: "/api/v1/notifications/reminders" });
  } catch (error) {
    return fail(error, requestId);
  }
}
