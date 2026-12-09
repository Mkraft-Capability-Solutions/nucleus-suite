import { z } from "zod";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";
import { NextResponse } from "next/server";
import { REPORT_DOMAINS } from "@/lib/reports/types";
import { listCatalog } from "@/server/modules/reports/service";

export const dynamic = "force-dynamic";

const querySchema = z.object({ domain: z.enum(REPORT_DOMAINS).optional() });

/** GET /api/v1/reports/catalog?domain= : the reports the caller's role may open (RBAC-filtered), with favourite flags. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const parsed = querySchema.safeParse({ domain: new URL(request.url).searchParams.get("domain") ?? undefined });
    if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The domain filter is invalid.", details: [{ field: "domain", issue: "invalid_domain" }] });
    const items = await listCatalog(access, parsed.data.domain ?? null);
    return NextResponse.json({ data: items.map((item) => ({ type: "report", version: 1, ...item })), meta: { requestId, total: items.length }, links: { self: "/api/v1/reports/catalog" } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
