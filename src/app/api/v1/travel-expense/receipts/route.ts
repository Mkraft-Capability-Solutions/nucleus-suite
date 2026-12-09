import { handleReceiptUpload } from "@/server/modules/travel-expense/handler";

export const dynamic = "force-dynamic";

/** POST (Idempotency-Key): upload one receipt (MIME, size and content checked against the tenant policy). */
export async function POST(request: Request) {
  return handleReceiptUpload(request);
}
