import { handleListTasks } from "@/server/modules/workflow/handler";

export const dynamic = "force-dynamic";

/** The caller's pending workflow tasks (own and delegated), across every process. */
export async function GET(request: Request) {
  return handleListTasks(request);
}
