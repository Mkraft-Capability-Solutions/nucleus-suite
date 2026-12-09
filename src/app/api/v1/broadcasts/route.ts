import { NextResponse } from "next/server";
import { listBroadcastFeed, publishBroadcast, publishBroadcastSchema } from "@/server/modules/engagement-broadcasts/broadcasts";
import { systemAccess } from "@/server/jobs/worker";
import { ensureDailyReminders } from "@/server/modules/engagement-broadcasts/reminders";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, ok, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/**
 * The viewer's announcement feed. Loading it also makes sure today's automated
 * reminders have run for the tenant, so birthdays and visa notices appear even
 * where no cron is configured; the run is once per tenant per day and never
 * double-notifies.
 */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    try {
      await ensureDailyReminders(await systemAccess(access.tenantId));
    } catch (error) {
      console.warn("Daily reminders could not run on load", error instanceof Error ? error.message : error);
    }
    const feed = await listBroadcastFeed(access);
    return NextResponse.json({ data: feed, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const parsed = publishBroadcastSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The announcement is invalid.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    }
    const result = await publishBroadcast(access, parsed.data, requestId);
    return ok({ type: "announcement", id: result.id, version: 1, attributes: result, requestId, self: "/api/v1/broadcasts" });
  } catch (error) {
    return fail(error, requestId);
  }
}
