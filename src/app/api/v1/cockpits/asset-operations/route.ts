import { NextResponse } from "next/server";
import { canAccessCockpit, cockpitById } from "@/lib/cockpit-catalog";
import { buildBoard } from "@/server/dashboards";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

/**
 * S11 Asset Operations aggregation endpoint. Read-only.
 *
 * The figures are the S11 dashboard board (`GET /api/v1/dashboards/s11`, panels over the asset register), served here
 * so the console's boot prefetch and any cockpit client use the same URL as every other console. The cockpit rule
 * (`workforce.assets.team.read`, an administrative principal or the asset-admin role) is enforced before the board is
 * read, and the board enforces its own permission again.
 */
export const dynamic = "force-dynamic";

const COCKPIT_ID = "asset-operations";

export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const cockpit = cockpitById(COCKPIT_ID);
    if (!cockpit || !canAccessCockpit(cockpit, access.context.permissions, access.context.roles)) {
      throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This cockpit is not permitted for the current role." });
    }
    const data = await buildBoard(access, "s11", { location: null, department: null, months: 12 });
    return NextResponse.json(
      { data, meta: { requestId, tenantId: access.tenantId, cockpit: cockpit.code, generatedAt: data.generatedAt }, links: { self: cockpit.endpoint } },
      { headers: { "cache-control": "no-store", "x-request-id": requestId } },
    );
  } catch (error) {
    return fail(error, requestId);
  }
}
