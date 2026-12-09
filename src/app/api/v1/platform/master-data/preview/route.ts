import { NextResponse } from "next/server";
import { previewMasterData } from "@/server/master-data/service";
import { requirePlatformAdminForBody } from "@/server/platform-admin/access";
import { fail, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Read-only preview: per master table, how many rows exist and how many would be inserted. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdminForBody(request, "master_data.run");
    const data = await previewMasterData(admin, await request.json().catch(() => null));
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
