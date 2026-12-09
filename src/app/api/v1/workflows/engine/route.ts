import { handleEngineAdmin } from "@/server/modules/workflow/handler";

export const dynamic = "force-dynamic";

/** Workflow administrators: reconciliation and dead letters (GET); seed, mode, backfill, replay (POST). */
export async function GET(request: Request) {
  return handleEngineAdmin(request);
}

export async function POST(request: Request) {
  return handleEngineAdmin(request);
}
