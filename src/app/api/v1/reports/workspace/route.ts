import { NextResponse } from "next/server";
import { requireAccess } from "@/server/platform/access";
import { fail, requestIdFrom } from "@/server/platform/http";
import { libraryState } from "@/server/modules/reports/service";

export const dynamic = "force-dynamic";

/** GET /api/v1/reports/workspace : the caller's run history and saved filter views. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const state = await libraryState(access);
    return NextResponse.json({ data: state, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
