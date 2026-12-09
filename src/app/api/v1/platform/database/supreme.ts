import { requirePlatformAdmin, type PlatformAdmin } from "@/server/platform-admin/access";
import type { PlatformCapability } from "@/server/platform-control/policy";
import { HttpError } from "@/server/platform/http";

/** Database routes exist only for the supreme admin: every other signed-in principal gets 404, never 403. */
export async function requireSupreme(request: Request, capability: Extract<PlatformCapability, "database.backup" | "database.restore">): Promise<PlatformAdmin> {
  try {
    return await requirePlatformAdmin(request, capability);
  } catch (error) {
    if (error instanceof HttpError && error.status === 403) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Not found." });
    throw error;
  }
}

export const noStore = (requestId: string) => ({ "cache-control": "no-store", "x-request-id": requestId });
