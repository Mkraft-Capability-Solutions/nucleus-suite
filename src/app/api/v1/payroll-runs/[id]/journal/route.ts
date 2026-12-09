import { NextResponse } from "next/server";
import { requireAccess } from "@/server/platform/access";
import { fail, requestIdFrom, requireIdempotencyKey } from "@/server/platform/http";
import { getJournal } from "@/server/payroll/service";
import { postJournal } from "@/server/payroll/gl";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const { id } = await params;
    const result = await getJournal(access, id);
    return NextResponse.json({ data: { type: "payroll-journal", ...result }, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}

/** Posts the balanced general-ledger journal for a run. Idempotent per run and legal entity; the key guards a duplicate client submission. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    requireIdempotencyKey(request.headers);
    const { id } = await params;
    const result = await postJournal(access, id, requestId);
    return NextResponse.json({ data: { type: "payroll-journal", ...result }, meta: { requestId } }, { headers: { "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
