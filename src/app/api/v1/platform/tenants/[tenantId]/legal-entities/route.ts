import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { listPlatformTenantLegalEntities } from "@/server/platform-admin/service";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** GET: the company's legal entities (id and name). Platform administrator or super admin; read-only. */
export async function GET(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request);
    const { tenantId } = await params;
    if (!z.guid().safeParse(tenantId).success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Company identifier is invalid." });
    const data = await listPlatformTenantLegalEntities(admin, tenantId);
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) { return fail(error, requestId); }
}
