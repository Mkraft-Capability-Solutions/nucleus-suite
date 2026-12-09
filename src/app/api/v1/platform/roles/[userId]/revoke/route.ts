import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { revokeRole, revokeRoleSchema } from "@/server/platform-control/role-grants";
import { MANAGE_CAPABILITY } from "@/server/platform-control/policy";
import { fail, HttpError, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Revoke a control-plane role. Owner-level roles: supreme admin only; super admin: platform owner or supreme; requires Idempotency-Key. */
export async function POST(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    await requirePlatformAdmin(request, "super_admins.read");
    const key = requireIdempotencyKey(request.headers);
    const { userId } = await params;
    const parsed = revokeRoleSchema.safeParse(await request.json().catch(() => null));
    if (!z.string().min(1).max(128).safeParse(userId).success || !parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "User or role is invalid." });
    }
    const admin = await requirePlatformAdmin(request, MANAGE_CAPABILITY[parsed.data.roleCode]);
    const result = await revokeRole(admin, userId, parsed.data, key);
    return NextResponse.json({ data: result, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
