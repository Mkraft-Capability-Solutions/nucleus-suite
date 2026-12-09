import { NextResponse } from "next/server";
import { restoreBackup, restoreBackupSchema } from "@/server/platform-control/database-backup";
import { fail, HttpError, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { noStore, requireSupreme } from "../supreme";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Restores the default branch from a backup. Supreme admin, Idempotency-Key, typed confirmation and a fresh TOTP code. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const admin = await requireSupreme(request, "database.restore");
    const key = requireIdempotencyKey(request.headers);
    const parsed = restoreBackupSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Backup, confirmation and authenticator code are required." });
    const result = await restoreBackup(admin, parsed.data, key);
    return NextResponse.json({ data: result, meta: { requestId, replayed: result.replayed } }, { headers: noStore(requestId) });
  } catch (error) {
    return fail(error, requestId);
  }
}
