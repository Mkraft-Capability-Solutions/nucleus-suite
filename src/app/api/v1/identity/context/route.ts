import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  IdentityError,
  listTenantMemberships,
  resolveAuthorizationContext,
} from "@/server/identity/tenant-context";
import { recordAudit } from "@/server/platform/access";
import { requestIdFrom } from "@/server/platform/http";

import { ACTIVE_TENANT_COOKIE, LAST_TENANT_COOKIE, lastTenantCookieOptions, lastTenantValue } from "@/server/identity/active-tenant";
import { VIEW_AS_COOKIE } from "@/server/identity/view-as";
const bodySchema = z.object({ tenantId: z.guid() });
const headers = { "cache-control": "no-store" };

function failure(error: unknown) {
  if (error instanceof IdentityError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers });
  }
  return NextResponse.json({ error: "Identity context is temporarily unavailable" }, { status: 503, headers });
}

export async function GET(request: Request) {
  try {
    const activeTenantId = (await cookies()).get(ACTIVE_TENANT_COOKIE)?.value;
    const memberships = await listTenantMemberships(request.headers);
    const context = activeTenantId
      ? await resolveAuthorizationContext(request.headers, activeTenantId)
      : undefined;
    return NextResponse.json({ memberships, context }, { headers });
  } catch (error) {
    return failure(error);
  }
}

export async function POST(request: Request) {
  const fetchSite = request.headers.get("sec-fetch-site");
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return NextResponse.json({ error: "Cross-origin request rejected" }, { status: 403, headers });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "A valid tenant is required" }, { status: 400, headers });
  }

  try {
    const context = await resolveAuthorizationContext(request.headers, parsed.data.tenantId, { strict: true });
    const response = NextResponse.json({ context }, { headers });
    response.cookies.set(ACTIVE_TENANT_COOKIE, context.tenantId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 12,
    });
    // Remembered for the next sign-in on this browser (sign-out clears only the active-tenant cookie).
    response.cookies.set(LAST_TENANT_COOKIE, lastTenantValue(context.actorUserId, context.tenantId), lastTenantCookieOptions());
    // Switching company ends any demo "view as": the persona belongs to the previous company.
    response.cookies.set(VIEW_AS_COOKIE, "", { path: "/", maxAge: 0 });
    await recordAudit(
      { context, tenantId: context.tenantId },
      { action: "tenant.switch", entityType: "tenant", entityId: context.tenantId, reason: "Active tenant selected", requestId: requestIdFrom(request.headers) },
    );
    return response;
  } catch (error) {
    return failure(error);
  }
}
