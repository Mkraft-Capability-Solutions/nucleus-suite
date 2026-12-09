import { sqlClient } from "@/lib/db";
import { requireAccess, tenantTx } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";
import { fileStore, keyBelongsToTenant } from "@/server/storage";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The signed-in tenant's own logo (light or dark background) from the bucket. */
export async function GET(request: Request, { params }: { params: Promise<{ variant: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const { variant } = await params;
    if (variant !== "light" && variant !== "dark") throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
    const [rows] = await tenantTx(access, [sqlClient`select settings->'branding'->>${variant === "light" ? "logoObjectKeyLight" : "logoObjectKeyDark"} as object_key from tenant_settings where tenant_id = ${access.tenantId} limit 1`]);
    const key = (rows as Array<{ object_key: string | null }>)[0]?.object_key;
    const store = fileStore();
    const stream = key && store && keyBelongsToTenant(key, access.tenantId) ? await store.get(key) : null;
    if (!stream) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
    return new Response(stream, { headers: { "content-type": "image/svg+xml", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:", "cache-control": "private, max-age=300", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
