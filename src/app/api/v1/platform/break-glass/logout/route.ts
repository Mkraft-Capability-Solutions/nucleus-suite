import { NextResponse } from "next/server";
import { readCookie, revokeSessionToken } from "@/server/platform-control/break-glass";
import { BREAK_GLASS } from "@/server/platform-control/policy";
import { fail, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Ends the break-glass session (server-side revoke, audited) and clears the cookie. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const token = readCookie(request.headers.get("cookie"), BREAK_GLASS.cookieName);
    await revokeSessionToken(token);
    const response = NextResponse.json({ data: { signedOut: true }, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
    response.cookies.set(BREAK_GLASS.cookieName, "", { httpOnly: true, sameSite: "strict", secure: true, path: "/", maxAge: 0 });
    return response;
  } catch (error) {
    return fail(error, requestId);
  }
}
