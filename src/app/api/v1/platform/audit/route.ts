import { NextResponse } from "next/server";
import { z } from "zod";
import { requirePlatformAdmin } from "@/server/platform-admin/access";
import { listPlatformAudit } from "@/server/platform-control/role-grants";
import { fail, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

const PAGE = { default: 50, max: 200 } as const;
const query = z.object({ limit: z.coerce.number().int().min(1).max(PAGE.max).default(PAGE.default), before: z.string().max(40).optional() });

/** Platform audit trail scoped to the viewer (supreme rows hidden from everyone else); total from the same view. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "audit.read");
    const params = Object.fromEntries(new URL(request.url).searchParams);
    const page = query.safeParse(params);
    const { rows, total } = await listPlatformAudit(admin, page.success ? page.data : { limit: PAGE.default });
    return NextResponse.json({ data: rows, meta: { requestId, total, nextBefore: rows.length ? rows[rows.length - 1]!.createdAt : null } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
