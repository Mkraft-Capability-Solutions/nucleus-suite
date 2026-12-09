import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { assignOwnerSchema, assignTenantOwner } from "@/server/platform-control/role-grants";
import { fail, HttpError, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Assigns a company to a super admin (`ownerUserId: null` = held by the platform owner). Supreme and owner only. */
export async function PUT(request: Request, { params }: { params: Promise<{ tenantId: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "tenants.assign_owner");
    const key = requireIdempotencyKey(request.headers);
    const { tenantId } = await params;
    const parsed = assignOwnerSchema.safeParse(await request.json().catch(() => null));
    if (!z.guid().safeParse(tenantId).success || !parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Company or owner is invalid." });
    const result = await assignTenantOwner(admin, tenantId, parsed.data, key);
    return NextResponse.json({ data: result, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
