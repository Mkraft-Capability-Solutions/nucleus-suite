import { NextResponse } from "next/server";
import { breakGlassLogin, breakGlassLoginSchema } from "@/server/platform-control/break-glass";
import { BREAK_GLASS } from "@/server/platform-control/policy";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/**
 * Sign-in (email + password + TOTP) for the hidden operators (platform admin, platform owner). The first sign-in of an
 * account without an authenticator returns the enrolment (QR) instead of a session; the next call with a code opens it. Rate-limited per account and per
 * client; every attempt is recorded in platform.login_attempts. Sets a short, HTTP-only, strict session cookie.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const parsed = breakGlassLoginSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Enter the email, password and six-digit authenticator code." });
    const session = await breakGlassLogin(parsed.data, request.headers);
    if (session.kind === "enrol") {
      return NextResponse.json({ data: { enrolment: session.enrolment }, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
    }
    const response = NextResponse.json({ data: { expiresAt: session.expiresAt.toISOString() }, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
    response.cookies.set(BREAK_GLASS.cookieName, session.token, {
      httpOnly: true,
      sameSite: "strict",
      secure: true,
      path: "/",
      maxAge: BREAK_GLASS.sessionMinutes * 60,
    });
    return response;
  } catch (error) {
    return fail(error, requestId);
  }
}
