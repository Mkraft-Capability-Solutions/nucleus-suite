import { NextResponse } from "next/server";
import { createBackup, createBackupSchema, listBackups } from "@/server/platform-control/database-backup";
import { fail, HttpError, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { noStore, requireSupreme } from "../supreme";

export const dynamic = "force-dynamic";

/** Database backups (Neon branches). Supreme admin only. */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requireSupreme(request, "database.backup");
    return NextResponse.json({ data: await listBackups(admin), meta: { requestId } }, { headers: noStore(requestId) });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** Creates a backup of the default branch. Requires Idempotency-Key. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requireSupreme(request, "database.backup");
    const key = requireIdempotencyKey(request.headers);
    const parsed = createBackupSchema.safeParse((await request.json().catch(() => ({}))) ?? {});
    if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "The backup label is invalid." });
    const result = await createBackup(admin, parsed.data, key);
    return NextResponse.json({ data: result.backup, meta: { requestId, replayed: result.replayed } }, { status: result.replayed ? 200 : 201, headers: noStore(requestId) });
  } catch (error) {
    return fail(error, requestId);
  }
}
