import "server-only";
import { NextResponse } from "next/server";
import { requireAccess } from "@/server/platform/access";
import { fail, requestIdFrom } from "@/server/platform/http";
import { markAllNotificationsRead } from "./service";

/** POST /api/v1/notifications/read-all: marks the caller's notifications read; none are removed. */
export async function handleReadAll(request: Request): Promise<NextResponse> {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const data = await markAllNotificationsRead(access);
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
