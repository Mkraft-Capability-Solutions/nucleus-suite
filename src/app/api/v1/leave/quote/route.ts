import { handleLeaveQuote } from "@/server/modules/leave-quote/handler";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handleLeaveQuote(request);
}
