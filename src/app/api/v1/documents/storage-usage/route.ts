import { NextResponse } from "next/server";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";
import { getStorageUsage, storageUsageQuerySchema } from "@/server/documents/library";

export const dynamic = "force-dynamic";

/** Used and allowed document storage, in bytes, for one employee and (for HR) the whole organisation. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([, value]) => value !== ""));
    const parsed = storageUsageQuerySchema.safeParse(params);
    if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The filters are invalid.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    return NextResponse.json({ data: await getStorageUsage(access, parsed.data), meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
