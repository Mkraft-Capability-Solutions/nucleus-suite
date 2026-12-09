import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { startMfaEnrolment } from "@/server/platform-control/principal-mfa";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Starts authenticator enrolment for a platform owner or super admin (D6). Returns the secret once, never stored in clear. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "tenants.read", { allowPendingMfa: true });
    if (!admin.userId) throw new HttpError({ status: 409, code: "CONFLICT", message: "This account already uses its own authenticator." });
    const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);
    const data = await startMfaEnrolment(session?.session?.token, admin.email ?? admin.userId);
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
