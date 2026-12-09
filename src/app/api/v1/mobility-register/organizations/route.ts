import { NextResponse } from "next/server";
import { requireAccess } from "@/server/platform/access";
import { fail, requestIdFrom } from "@/server/platform/http";
import { listMobilityOrganizations } from "@/server/modules/hrms-shared/talent-mobility";

export const dynamic = "force-dynamic";

/** Target-organization choices for a mobility request, and each employee's current company. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const data = await listMobilityOrganizations(access);
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
