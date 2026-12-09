import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { grantRole, grantRoleSchema, listRoleGrants } from "@/server/platform-control/role-grants";
import { MANAGE_CAPABILITY } from "@/server/platform-control/policy";
import { fail, HttpError, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";

export const dynamic = "force-dynamic";

const headers = (requestId: string) => ({ "cache-control": "no-store", "x-request-id": requestId });

/** Active platform role grants the viewer may see (scoped view). */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "super_admins.read");
    return NextResponse.json({ data: await listRoleGrants(admin), meta: { requestId } }, { headers: headers(requestId) });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** Grant a control-plane role to an existing user by email. Requires Idempotency-Key. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    await requirePlatformAdmin(request, "super_admins.read");
    const key = requireIdempotencyKey(request.headers);
    const parsed = grantRoleSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Enter a valid email address and role.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    }
    const admin = await requirePlatformAdmin(request, MANAGE_CAPABILITY[parsed.data.roleCode]);
    const result = await grantRole(admin, parsed.data, key);
    return NextResponse.json({ data: result, meta: { requestId } }, { status: result.changed ? 201 : 200, headers: headers(requestId) });
  } catch (error) {
    return fail(error, requestId);
  }
}
