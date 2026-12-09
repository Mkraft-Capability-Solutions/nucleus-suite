import { handleContext } from "@/server/modules/travel-expense/handler";

export const dynamic = "force-dynamic";

/** GET: the caller's travel & expense context — entity currency, tenant policy, receipt limits, capabilities. */
export async function GET(request: Request) {
  return handleContext(request);
}
