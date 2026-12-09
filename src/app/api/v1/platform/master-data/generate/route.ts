import { NextResponse } from "next/server";
import { generateMasterData } from "@/server/master-data/service";
import { requirePlatformAdminForBody } from "@/server/platform-admin/access";
import { fail, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Inserts missing master data for one company. Requires Idempotency-Key; never updates or deletes rows. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdminForBody(request, "master_data.run");
    const { result, replayed } = await generateMasterData(admin, await request.json().catch(() => null), request.headers);
    return NextResponse.json({ data: result, meta: { requestId, replayed } }, { status: replayed ? 200 : 201, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
