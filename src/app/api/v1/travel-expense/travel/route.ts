import { handleCreate, handleList } from "@/server/modules/travel-expense/handler";

export const dynamic = "force-dynamic";

/** GET ?view=mine|approvals|finance&status=&page=&pageSize= — travel-on-duty requests the caller may see. */
export async function GET(request: Request) {
  return handleList(request, "travel");
}

/** POST (Idempotency-Key): raise a travel request, submitted to the reporting manager unless `submit: false`. */
export async function POST(request: Request) {
  return handleCreate(request, "travel");
}
