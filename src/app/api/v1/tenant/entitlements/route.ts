import { NextResponse } from "next/server";
import { landingConsole } from "@/lib/cockpit-catalog";
import { openableBoards } from "@/server/dashboards";
import { hasFullAccess } from "@/server/identity/full-access";
import { auth } from "@/lib/auth";
import { cached, sessionKey } from "@/server/identity/context-cache";
import { toSnapshot } from "@/lib/entitlements/resolve";
import { buildEntitlementTree } from "@/lib/entitlements/tree";
import { DEFAULT_CONSOLE, PLATFORM_PERSONA, resolvePersona } from "@/lib/personas";
import { listTenantMemberships } from "@/server/identity/tenant-context";
import { personaOptions } from "@/server/identity/view-as";
import { loadTenantBrand } from "@/server/identity/tenant-brand";
import { composeRoleLabels, platformRoleRefs } from "@/server/identity/role-labels";
import { isPlatformAdmin } from "@/server/platform-admin/access";
import {
  applyEntitlementChanges,
  entitlementChangesSchema,
  entitlementsFor,
} from "@/server/entitlements/service";
import { enforce, requireAccess, uuidOrNull } from "@/server/platform/access";
import { fail, HttpError, requestIdFrom } from "@/server/platform/http";

export const dynamic = "force-dynamic";

/** The signed-in user's id and email, cached with the session like the access context (they never change within one). */
async function cachedSessionUser(headers: Headers): Promise<{ id: string; email: string } | null> {
  const key = sessionKey(headers);
  const load = async () => {
    const user = (await auth.api.getSession({ headers }).catch(() => null))?.user;
    return user ? { id: user.id, email: user.email } : null;
  };
  return key ? cached(`session-user:${key}`, [`session:${key}`], load) : load();
}

/** True only for a signed-in platform operator with zero tenant memberships; any lookup failure falls through to the normal 401/403 path. */
async function platformOperatorWithoutCompany(requestHeaders: Headers): Promise<boolean> {
  try {
    const session = await cachedSessionUser(requestHeaders);
    if (!session) return false;
    const memberships = await listTenantMemberships(requestHeaders);
    if (memberships.length > 0) return false;
    return await isPlatformAdmin(session);
  } catch {
    return false;
  }
}

const headers = (requestId: string) => ({ "cache-control": "no-store", "x-request-id": requestId });

/**
 * The active organisation's plan for the signed-in member: which modules, sub-modules and features
 * are on, their settings, and the member's persona. The workspace navigation is built from this.
 */
export async function GET(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    // A platform operator who belongs to no company yet has no tenant context: answer with the platform
    // access only (no tenant data, nothing to resolve) so the console can open and create the first company.
    const operatorOnly = await platformOperatorWithoutCompany(request.headers);
    if (operatorOnly) {
      return NextResponse.json(
        {
          data: {
            tenant: null,
            memberships: [],
            persona: PLATFORM_PERSONA,
            defaultConsole: DEFAULT_CONSOLE[PLATFORM_PERSONA],
            roleCodes: [],
            ...composeRoleLabels(await platformRoleRefs((await cachedSessionUser(request.headers))?.id ?? ""), []),
            platformAdmin: true,
            canManage: false,
            snapshot: { active: [], config: {} },
          },
          meta: { requestId },
        },
        { headers: headers(requestId) },
      );
    }
    const access = await requireAccess(request);
    const [resolved, memberships, session, brand] = await Promise.all([
      entitlementsFor(access),
      listTenantMemberships(request.headers),
      cachedSessionUser(request.headers),
      loadTenantBrand(access),
    ]);
    // Not cached with the session: a revoked platform operator loses the console on the next request.
    // While viewing as another member ("view as", migrations 0078/0082) the shell shows that member's product, so the
    // real user's platform role neither elevates the persona nor adds the Platform menu (platform APIs re-check anyway).
    const platformAdmin = access.context.viewedBy ? false : await isPlatformAdmin(session);
    const persona = resolvePersona(access.context.roles, { platformAdmin, hasMembership: true });
    const tenant = memberships.find((membership) => membership.tenantId === access.tenantId);
    // Demo "view as" (migration 0078): the member being viewed, so the shell shows their name and profile.
    const viewed = access.context.viewedBy
      ? (await personaOptions(access.context.viewedBy, access.tenantId)).find((option) => option.membershipId === access.context.membershipId)
      : undefined;
    const canManage = access.context.permissions.includes("tenant.manage");
    const detail = new URL(request.url).searchParams.get("detail") === "tree";
    // Codes (S1…S10) of the cockpits this member may open: the same rule each cockpit endpoint enforces (owner and
    // super_admin open every cockpit). The default console is one of them, so neither the boot prefetch nor the landing
    // dashboard requests a cockpit the member would be refused.
    const { defaultConsole, cockpits } = landingConsole(DEFAULT_CONSOLE[persona], access.context.permissions, access.context.roles, hasFullAccess(access.context.permissions));
    return NextResponse.json(
      {
        data: {
          tenant: tenant ? { id: tenant.tenantId, name: brand.displayName ?? tenant.tenantName, slug: tenant.tenantSlug, brand } : { id: access.tenantId, brand },
          memberships: memberships.map((membership) => ({ id: membership.tenantId, name: membership.tenantName, slug: membership.tenantSlug })),
          persona,
          defaultConsole,
          roleCodes: access.context.roles,
          viewingAs: viewed ? { id: access.context.actorUserId, name: viewed.name, email: viewed.email } : null,
          cockpits,
          // Codes of the dashboards (/api/v1/dashboards/sN) the member may open: the same rule that route enforces. Employee
          // home (S8) and manager (S7) boards are open to every member, so the Home menu shows even before roles are granted.
          boards: openableBoards(access).map((board) => board.toUpperCase()),
          ...composeRoleLabels(platformAdmin && session ? await platformRoleRefs(session.id) : [], access.context.roleDetails),
          platformAdmin,
          canManage,
          // The member's own permission keys, so the client never requests a list it may not read ("*" = full access).
          permissions: hasFullAccess(access.context.permissions) ? ["*"] : access.context.permissions,
          snapshot: toSnapshot(resolved),
          ...(detail ? { tree: buildEntitlementTree(resolved) } : {}),
        },
        meta: { requestId },
      },
      { headers: headers(requestId) },
    );
  } catch (error) {
    return fail(error, requestId);
  }
}

/**
 * Organisation administrators (tenant.manage) switch features and edit settings inside the
 * sub-modules their plan includes. Modules and sub-modules are changed by the platform operator.
 */
export async function PATCH(request: Request) {
  const requestId = requestIdFrom(request.headers);
  try {
    const access = await requireAccess(request);
    enforce(access.context, "tenant.manage", { tenantId: access.tenantId });
    const parsed = entitlementChangesSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Send a list of changes: { changes: [{ key, enabled?, config? }] }." });
    }
    const resolved = await applyEntitlementChanges({
      tenantId: access.tenantId,
      actorUserId: access.context.actorUserId,
      membershipId: access.context.membershipId,
      authority: "tenant",
      changes: parsed.data.changes,
      reason: parsed.data.reason,
      requestId: uuidOrNull(requestId),
    });
    return NextResponse.json(
      { data: { snapshot: toSnapshot(resolved), tree: buildEntitlementTree(resolved) }, meta: { requestId } },
      { headers: headers(requestId) },
    );
  } catch (error) {
    return fail(error, requestId);
  }
}
