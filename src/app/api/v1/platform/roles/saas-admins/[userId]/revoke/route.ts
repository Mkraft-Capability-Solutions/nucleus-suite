import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { revokeSaasAdmin, revokeSaasAdminSchema } from "@/server/platform-control/role-grants";
import { fail, HttpError, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Revoke `saas_admin` with a reason. A super admin may revoke only SaaS admins scoped to its companies. Requires Idempotency-Key. */
export async function POST(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "saas_admins.manage");
    const key = requireIdempotencyKey(request.headers);
    const { userId } = await params;
    const parsed = revokeSaasAdminSchema.safeParse(await request.json().catch(() => null));
    if (!z.string().min(1).max(128).safeParse(userId).success || !parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "User or reason is invalid." });
    }
    const result = await revokeSaasAdmin(admin, userId, parsed.data, key);
    return NextResponse.json({ data: result, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
