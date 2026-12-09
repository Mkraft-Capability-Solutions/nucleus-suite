import { handleClaimsExport } from "@/server/modules/travel-expense/handler";

export const dynamic = "force-dynamic";

/** GET ?status=&from=&to= — the finance claims register as CSV (tenant-wide approvers only). */
export async function GET(request: Request) {
  return handleClaimsExport(request);
}
