import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, rejectCrossOrigin, requestIdFrom } from "@/server/platform/http";
import { removeView } from "@/server/modules/reports/service";

export const dynamic = "force-dynamic";

/** DELETE /api/v1/reports/views/{id} : remove one of the caller's own saved views. */
export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    rejectCrossOrigin(request);
    const access = await requireAccess(request);
    const id = z.guid().safeParse((await params).id);
    if (!id.success) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The saved view was not found." });
    await removeView(access, id.data);
    return new NextResponse(null, { status: 204, headers: { "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
