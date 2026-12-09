import { NextResponse } from "next/server";
import { listDemoBatches } from "@/server/demo-data/service";
import { requirePlatformAdmin, scopedTenantSlugs } from "@/server/platform-admin/access";
import { fail, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Recent demo-data reports (newest first) from audit_events. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "demo_data.run");
    const slugs = await scopedTenantSlugs(admin);
    const batches = (await listDemoBatches()).filter((batch) => !slugs || slugs.has(batch.tenant));
    return NextResponse.json({ data: batches, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
