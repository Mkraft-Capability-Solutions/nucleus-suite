import { installLetterExamples } from "@/server/modules/letters/workbench";
import { requireAccess } from "@/server/platform/access";
import { fail, ok, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** Save every built-in example letter the workspace does not already hold. */
export async function POST(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    const result = await installLetterExamples(access, requestId);
    return ok({ type: "letter-examples", id: "examples", version: 1, attributes: result, requestId, self: "/api/v1/letters/workbench/examples" });
  } catch (error) {
    return fail(error, requestId);
  }
}
