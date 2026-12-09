import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { totpCodeSchema, verifyMfa } from "@/server/platform-control/principal-mfa";
import { PLATFORM_MFA } from "@/server/platform-control/policy";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Verifies an authenticator code; confirms enrolment and sets the step-up cookie bound to this session (D6). */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "tenants.read", { allowPendingMfa: true });
    if (!admin.userId) throw new HttpError({ status: 409, code: "CONFLICT", message: "This account already uses its own authenticator." });
    const parsed = totpCodeSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Enter the six-digit authenticator code." });
    const session = await auth.api.getSession({ headers: request.headers }).catch(() => null);
    const result = await verifyMfa(session?.session?.token, parsed.data.code);
    const response = NextResponse.json({ data: { expiresAt: result.expiresAt.toISOString() }, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
    response.cookies.set(PLATFORM_MFA.cookieName, result.token, { httpOnly: true, sameSite: "strict", secure: true, path: "/", maxAge: PLATFORM_MFA.sessionHours * 3600 });
    return response;
  } catch (error) {
    return fail(error, requestId);
  }
}
