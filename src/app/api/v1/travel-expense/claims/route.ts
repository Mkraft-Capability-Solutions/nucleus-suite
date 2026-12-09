import { handleCreate, handleList } from "@/server/modules/travel-expense/handler";

export const dynamic = "force-dynamic";

/** GET ?view=mine|approvals|finance&status=&travelId=&page=&pageSize= — expense claims the caller may see. */
export async function GET(request: Request) {
  return handleList(request, "claim");
}

/** POST (Idempotency-Key): raise an expense claim with line items, submitted unless `submit: false`. */
export async function POST(request: Request) {
  return handleCreate(request, "claim");
}
