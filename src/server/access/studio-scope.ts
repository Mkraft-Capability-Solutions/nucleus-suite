import "server-only";

import { z } from "zod";
import { auth } from "@/lib/auth";
import { isPlatformAdmin, requirePlatformAdmin, type PlatformAdmin } from "@/server/platform-admin/access";
import { auditPlatformStudioSwitch } from "@/server/platform-admin/service";
import { requireAccess, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";

/**
 * Tenant scope of an Access Control Studio request.
 * - No `tenantId` query parameter, or the caller's own tenant: the caller's tenant (every query runs in `tenantTx`).
 * - Another tenant: platform operators only (control-plane principal, src/server/platform-admin/access.ts), read-only
 *   and audited; everyone else gets 403.
 * Membership decides who belongs to a company; the email domain is never used for scoping.
 */
export type StudioScope = { kind: "tenant"; access: Access } | { kind: "platform"; admin: PlatformAdmin; tenantId: string };

export type StudioScopeDeps = {
  requireAccess: (request: Request, tenantId?: string) => Promise<Access>;
  sessionUser: (request: Request) => Promise<{ id: string; email: string } | null>;
  isPlatformAdmin: (user: { id: string; email: string } | null) => Promise<boolean>;
  requirePlatformAdmin: (request: Request, tenantId: string) => Promise<PlatformAdmin>;
  audit: (admin: PlatformAdmin, tenantId: string, resource: string) => Promise<void>;
};

const defaultDeps: StudioScopeDeps = {
  requireAccess: (request, tenantId) => requireAccess(request, tenantId),
  sessionUser: async (request) => {
    const user = (await auth.api.getSession({ headers: request.headers }).catch(() => null))?.user;
    return user ? { id: user.id, email: user.email } : null;
  },
  isPlatformAdmin,
  requirePlatformAdmin: (request, tenantId) => requirePlatformAdmin(request, "tenants.read", { tenantId }),
  audit: auditPlatformStudioSwitch,
};

const forbidden = () => new HttpError({ status: 403, code: "FORBIDDEN", message: "You can only manage access for your own organisation." });

export async function resolveStudioScope(request: Request, options: { write?: boolean } = {}, deps: StudioScopeDeps = defaultDeps): Promise<StudioScope> {
  const requested = new URL(request.url).searchParams.get("tenantId");
  if (!requested) return { kind: "tenant", access: await deps.requireAccess(request) };
  if (!z.guid().safeParse(requested).success) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Company identifier is invalid." });

  // Resolve against the requested tenant so a member of several companies is served from that membership.
  const access = await deps.requireAccess(request, requested).catch((error: unknown) => {
    if (error instanceof HttpError && error.status === 403) return null;
    throw error;
  });
  if (access && access.tenantId === requested) return { kind: "tenant", access };

  if (!(await deps.isPlatformAdmin(await deps.sessionUser(request)))) throw forbidden();
  if (options.write) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "Another company's access is changed by its own administrators." });
  }
  const admin = await deps.requirePlatformAdmin(request, requested);
  await deps.audit(admin, requested, new URL(request.url).pathname);
  return { kind: "platform", admin, tenantId: requested };
}

/** Writes and per-record reads accept only the caller's own tenant; a foreign `tenantId` is 403 for everyone. */
export async function requireStudioTenantAccess(request: Request, deps: StudioScopeDeps = defaultDeps): Promise<Access> {
  const scope = await resolveStudioScope(request, { write: true }, deps);
  if (scope.kind !== "tenant") throw forbidden();
  return scope.access;
}
