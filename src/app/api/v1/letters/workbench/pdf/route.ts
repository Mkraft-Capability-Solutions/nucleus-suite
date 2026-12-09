import { renderLetterDraftPdf, renderLetterSchema } from "@/server/modules/letters/workbench";
import { requireAccess } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** The workbench draft for one employee as a PDF on the company letterhead. Nothing is saved. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const parsed = renderLetterSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "A subject, a body and an employee are required.", details: parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })) });
    }
    const file = await renderLetterDraftPdf(access, parsed.data);
    return new Response(Buffer.from(file.bytes), { headers: { "content-type": "application/pdf", "content-disposition": `inline; filename="${file.fileName}"`, "cache-control": "no-store", "x-request-id": requestId } });
  } catch (error) {
    return fail(error, requestId);
  }
}
