import { handleReadAll } from "@/server/modules/notifications/handler";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  return handleReadAll(request);
}
