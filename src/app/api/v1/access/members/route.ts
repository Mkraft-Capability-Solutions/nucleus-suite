import { resolveStudioScope } from "@/server/access/studio-scope";
import { listPlatformTenantMemberSummaries } from "@/server/platform-admin/service";
import { fail, ok, requestIdFrom } from "@/server/platform/http";
import { listMembers } from "@/server/access/member-access";

export const dynamic = "force-dynamic";

/**
 * GET lists tenant members with their active roles and override counts (membership.manage).
 * `?tenantId=` of another company: platform operators only (read-only, audited); everyone else 403.
 */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const scope = await resolveStudioScope(request);
    const items = scope.kind === "tenant" ? await listMembers(scope.access) : await listPlatformTenantMemberSummaries(scope.admin, scope.tenantId);
    return ok({ type: "member-list", id: "members", version: 1, attributes: { items }, requestId, self: "/api/v1/access/members" });
  } catch (error) {
    return fail(error, requestId);
  }
}
