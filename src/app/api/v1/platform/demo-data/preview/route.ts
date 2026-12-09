import { NextResponse } from "next/server";
import { previewDemoData } from "@/server/demo-data/service";
import { requirePlatformAdminForBody } from "@/server/platform-admin/access";
import { fail, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

/** Dry run: every step runs in a rolled-back transaction; returns the per-table counts. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdminForBody(request, "demo_data.run");
    const report = await previewDemoData(admin, await request.json().catch(() => null));
    return NextResponse.json({ data: report, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
