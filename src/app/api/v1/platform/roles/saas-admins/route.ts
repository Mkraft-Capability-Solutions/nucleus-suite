import { NextResponse } from "next/server";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { createSaasAdmin, listSaasAdmins } from "@/server/platform-admin/service";
import { canDo, saasAdminScopeProblem } from "@/server/platform-control/policy";
import { createSaasAdminSchema } from "@/server/platform-control/role-grants";
import { fail, HttpError, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";

export const dynamic = "force-dynamic";

const headers = (requestId: string) => ({ "cache-control": "no-store", "x-request-id": requestId });

/** SaaS admins (L3) the viewer may see (supreme admin and platform owner all; a super admin those scoped to its companies), with what the viewer may do. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "saas_admins.read");
    const meta = { requestId, canManage: canDo(admin.kind, "saas_admins.manage"), scopeRequired: saasAdminScopeProblem(admin.kind, null) !== null };
    return NextResponse.json({ data: await listSaasAdmins(admin), meta }, { headers: headers(requestId) });
  } catch (error) {
    return fail(error, requestId);
  }
}

/**
 * Create or invite a SaaS admin and grant `saas_admin` (ADR NEW_0018 amendment L3). Break-glass operator, platform
 * owner and super admin (company scope required, own companies only). Requires Idempotency-Key; audited in SQL.
 */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "saas_admins.manage");
    const key = requireIdempotencyKey(request.headers);
    const parsed = createSaasAdminSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Enter a valid email, name and reason.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    }
    const result = await createSaasAdmin(admin, parsed.data, key);
    return NextResponse.json({ data: result, meta: { requestId } }, { status: result.changed ? 201 : 200, headers: headers(requestId) });
  } catch (error) {
    return fail(error, requestId);
  }
}
