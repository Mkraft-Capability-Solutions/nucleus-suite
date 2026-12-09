import { NextResponse } from "next/server";
import { z } from "zod";
import { invalidate, sessionKey } from "@/server/identity/context-cache";
import { personaOptions, personaUser, VIEW_AS_COOKIE, VIEW_AS_MAX_AGE_SECONDS } from "@/server/identity/view-as";
import { recordAudit, requireAccess } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ membershipId: z.guid() });
const noStore = { "cache-control": "no-store" };

/**
 * Demo "view as" (migration 0078). GET lists the members the signed-in demo login may view the product as, in the
 * active company; for everyone else the list is empty and `enabled` is false. POST switches to one of them (or back to
 * the demo login itself). The database decides eligibility; this route never trusts the client.
 */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const realUserId = access.context.viewedBy ?? access.context.actorUserId;
    const options = await personaOptions(realUserId, access.tenantId);
    return NextResponse.json(
      { data: { enabled: options.length > 0, current: access.context.membershipId, options }, meta: { requestId } },
      { headers: { ...noStore, "x-request-id": requestId } },
    );
  } catch (error) {
    return fail(error, requestId);
  }
}

export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const fetchSite = request.headers.get("sec-fetch-site");
    if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
      throw new HttpError({ status: 403, code: "CROSS_ORIGIN_REJECTED", message: "Cross-origin request rejected." });
    }
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "A valid member is required." });

    const access = await requireAccess(request);
    const realUserId = access.context.viewedBy ?? access.context.actorUserId;
    const options = await personaOptions(realUserId, access.tenantId);
    const chosen = options.find((option) => option.membershipId === parsed.data.membershipId);
    if (!chosen) throw new HttpError({ status: 403, code: "VIEW_AS_NOT_ALLOWED", message: "You cannot view the product as this member." });
    if (!chosen.self) {
      const persona = await personaUser(realUserId, chosen.membershipId);
      if (!persona || persona.tenantId !== access.tenantId) {
        throw new HttpError({ status: 403, code: "VIEW_AS_NOT_ALLOWED", message: "You cannot view the product as this member." });
      }
    }

    await recordAudit(access, {
      action: "identity.view_as",
      entityType: "membership",
      entityId: chosen.membershipId,
      reason: chosen.self ? "Demo view returned to the demo login" : "Demo view switched to another member",
      requestId,
    });
    const session = sessionKey(request.headers);
    if (session) invalidate(`session:${session}`);
    const response = NextResponse.json({ data: { current: chosen.membershipId }, meta: { requestId } }, { headers: { ...noStore, "x-request-id": requestId } });
    response.cookies.set(VIEW_AS_COOKIE, chosen.self ? "" : chosen.membershipId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: chosen.self ? 0 : VIEW_AS_MAX_AGE_SECONDS,
    });
    return response;
  } catch (error) {
    return fail(error, requestId);
  }
}
