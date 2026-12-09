import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { checkIdempotency, requireAccess, storeIdempotency } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { listFiltersSchema, listLibrary, uploadSchema, uploadToLibrary } from "@/server/documents/library";

export const dynamic = "force-dynamic";

/** Documents the caller may see (everyone's for HR, one's own otherwise), newest first. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const params = Object.fromEntries([...new URL(request.url).searchParams.entries()].filter(([, value]) => value !== ""));
    const filters = listFiltersSchema.safeParse(params);
    if (!filters.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The filters are invalid." });
    const result = await listLibrary(access, filters.data);
    return NextResponse.json({ data: result.documents, meta: { requestId, truncated: result.truncated } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** Upload a file into a person's folder (base64 in JSON; checked by its bytes). Idempotency-Key required; a retry with the same key and payload returns the first result. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const key = requireIdempotencyKey(request.headers);
    const parsed = uploadSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The upload is incomplete.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    }
    const fingerprint = createHash("sha256").update(JSON.stringify(parsed.data)).digest("hex");
    const prior = await checkIdempotency(access, "documents.library_upload", key, fingerprint);
    if (prior.outcome === "conflict") throw new HttpError({ status: 409, code: "IDEMPOTENCY_KEY_REUSED", message: "This Idempotency-Key was already used with a different payload." });
    if (prior.outcome === "replay" && prior.responseLocator) {
      return NextResponse.json({ data: { id: prior.responseLocator, replayed: true }, meta: { requestId } }, { status: 200, headers: { "cache-control": "no-store", "x-request-id": requestId } });
    }
    const created = await uploadToLibrary(access, parsed.data, requestId);
    await storeIdempotency(access, "documents.library_upload", key, fingerprint, 201, created.id);
    return NextResponse.json({ data: created, meta: { requestId } }, { status: 201, headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
