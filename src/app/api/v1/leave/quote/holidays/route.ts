import { handleUpcomingHolidays } from "@/server/modules/leave-quote/handler";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return handleUpcomingHolidays(request);
}
