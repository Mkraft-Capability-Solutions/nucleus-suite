import { handleAction } from "@/server/modules/travel-expense/handler";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string; action: string }> };

/** POST (Idempotency-Key, If-Match): edit | submit | cancel | approve | financeApprove | return | reject | schedulePayroll | reimburse. */
export async function POST(request: Request, context: Context) {
  const { id, action } = await context.params;
  return handleAction(request, "claim", id, action);
}
