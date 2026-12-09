import { NextResponse } from "next/server";
import { runDemoDataRequest } from "@/server/demo-data/service";
import { requirePlatformAdminForBody } from "@/server/platform-admin/access";
import { fail, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Applies a seed or clean. Requires Idempotency-Key; destructive cleans require `confirm`. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdminForBody(request, "demo_data.run");
    const { report, replayed } = await runDemoDataRequest(admin, await request.json().catch(() => null), request.headers);
    return NextResponse.json({ data: report, meta: { requestId, replayed } }, { status: replayed ? 200 : 201, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
