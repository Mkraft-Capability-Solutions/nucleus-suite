import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { resetPlatformPrincipalPassword } from "@/server/platform-admin/service";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Issue a one-time password for a lower-level platform principal (shown once) and end its sessions. */
export async function POST(request: Request, { params }: { params: Promise<{ userId: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "tenant_users.manage");
    const { userId } = await params;
    if (!z.string().min(1).max(128).safeParse(userId).success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "User identifier is invalid." });
    }
    const data = await resetPlatformPrincipalPassword(admin, userId);
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
