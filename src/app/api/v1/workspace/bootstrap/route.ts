import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { databaseConfigured } from "@/lib/db";
import { getSettings } from "@/server/admin/service";
import { listTenantMemberships, resolveAuthorizationContext } from "@/server/identity/tenant-context";
import { PLATFORM_PERSONA } from "@/lib/personas";
import { isPlatformAdmin } from "@/server/platform-admin/access";
import { listNotifications } from "@/server/notifications/service";
import { ACTIVE_TENANT_COOKIE, type Access } from "@/server/platform/access";
import { fail, requestIdFrom } from "@/server/platform/http";
import { composeRoleLabels, platformRoleRefs } from "@/server/identity/role-labels";
import { personaOptions } from "@/server/identity/view-as";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    if (!databaseConfigured) {
      return NextResponse.json(
        { error: { code: "SERVICE_UNAVAILABLE", message: "Identity storage is not configured.", requestId } },
        { status: 503, headers: { "cache-control": "no-store", "x-request-id": requestId } },
      );
    }

    const session = await auth.api.getSession({ headers: request.headers });
    if (!session?.user) {
      return NextResponse.json(
        { error: { code: "UNAUTHORIZED", message: "Authentication required.", requestId } },
        { status: 401, headers: { "cache-control": "no-store", "x-request-id": requestId } },
      );
    }

    const memberships = await listTenantMemberships(request.headers);
    const activeTenantId = (await cookies()).get(ACTIVE_TENANT_COOKIE)?.value;
    const activeMembership = memberships.find((membership) => membership.tenantId === activeTenantId);
    const context = activeMembership
      ? await resolveAuthorizationContext(request.headers, activeMembership.tenantId)
      : null;

    // Independent reads run in parallel (each is its own database round trip); results are identical to the
    // sequential form, so permissions and fallbacks are unchanged.
    const access: Access | null = context ? { context, tenantId: context.tenantId } : null;
    const [settings, notifications, viewOptions, platformAdmin] = await Promise.all([
      access && access.context.permissions.includes("tenant.read") ? getSettings(access).catch(() => null) : Promise.resolve(null),
      access && access.context.permissions.includes("employee.read")
        ? listNotifications(access, false).catch(() => ({ items: [], unread: 0 }))
        : Promise.resolve<Awaited<ReturnType<typeof listNotifications>>>({ items: [], unread: 0 }),
      // Demo "view as" (migration 0078): show the member being viewed; `viewAs` drives the footer switcher.
      context ? personaOptions(context.viewedBy ?? context.actorUserId, context.tenantId) : Promise.resolve([]),
      isPlatformAdmin(session.user),
    ]);
    const viewed = context?.viewedBy ? viewOptions.find((option) => option.membershipId === context.membershipId) : undefined;
    const shownUser = viewed ? { id: context?.actorUserId ?? session.user.id, name: viewed.name, email: viewed.email } : { id: session.user.id, name: session.user.name, email: session.user.email };
    const platformRoles = platformAdmin ? await platformRoleRefs(session.user.id) : [];
    return NextResponse.json(
      {
        data: {
          user: shownUser,
          viewAs: viewOptions.length > 0 ? { current: context?.membershipId ?? null, options: viewOptions } : null,
          platformAdmin,
          ...composeRoleLabels(platformRoles, context?.roleDetails),
          persona: platformAdmin && memberships.length === 0 ? PLATFORM_PERSONA : null,
          memberships,
          context,
          settings,
          notifications,
        },
        meta: { requestId, generatedAt: new Date().toISOString() },
      },
      { headers: { "cache-control": "no-store", "x-request-id": requestId } },
    );
  } catch (error) {
    return fail(error, requestId);
  }
}
