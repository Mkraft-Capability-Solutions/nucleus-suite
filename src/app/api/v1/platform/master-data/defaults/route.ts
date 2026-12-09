import { NextResponse } from "next/server";
import { SUPPORTED_MASTER_COUNTRIES } from "@/server/master-data/packs";
import { ENTITY_KINDS, MASTER_LOCALES, PAY_KINDS } from "@/server/master-data/profile";
import { masterDefaults } from "@/server/master-data/service";
import { requirePlatformAdmin, scopedTenantSlugs } from "@/server/platform-admin/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Default master-data profile for a company (country pack + tenant row): GET ?tenant=<slug>. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requirePlatformAdmin(request, "master_data.run");
    const slug = new URL(request.url).searchParams.get("tenant");
    if (!slug) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: "tenant is required." });
    const slugs = await scopedTenantSlugs(admin);
    if (slugs && !slugs.has(slug.trim().toLowerCase())) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Company not found." });
    const data = { profile: await masterDefaults(slug), options: { countries: SUPPORTED_MASTER_COUNTRIES, locales: MASTER_LOCALES, entityKinds: ENTITY_KINDS, payKinds: PAY_KINDS } };
    return NextResponse.json({ data, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
