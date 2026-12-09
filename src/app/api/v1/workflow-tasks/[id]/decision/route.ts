import { handleDecideTask } from "@/server/modules/workflow/handler";

export const dynamic = "force-dynamic";

/** Approve, reject or complete one task. Requires Idempotency-Key; If-Match carries the instance version. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return handleDecideTask(request, id);
}
