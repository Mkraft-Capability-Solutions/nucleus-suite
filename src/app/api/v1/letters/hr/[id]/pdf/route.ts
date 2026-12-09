import { z } from "zod";
import { renderHrLetterPdf } from "@/server/letters/service";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** An issued HR letter (offer, appointment, confirmation, relieving, experience ...) on its company's letterhead. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const { id } = await params;
    if (!z.guid().safeParse(id).success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Invalid record reference." });
    const file = await renderHrLetterPdf(access, id);
    return new Response(Buffer.from(file.bytes), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${file.fileName}"`, "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
