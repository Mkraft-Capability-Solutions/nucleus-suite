/** httpOnly cookie holding the organisation the signed-in user is working in. */
export const ACTIVE_TENANT_COOKIE = "mkraft_active_tenant";

/**
 * httpOnly cookie remembering the organisation each user last worked in on this browser, so the next sign-in opens it
 * again (it outlives sign-out, unlike ACTIVE_TENANT_COOKIE). Value `<user id>.<tenant id>`: a hint only, honoured at
 * sign-in when it names the signing-in user AND one of their active memberships; it never grants access by itself.
 */
export const LAST_TENANT_COOKIE = "mkraft_last_tenant";
export const LAST_TENANT_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function lastTenantValue(userId: string, tenantId: string): string {
  return `${userId}.${tenantId}`;
}

/** The tenant id remembered for this user, or null when the cookie is absent, malformed or names another user. */
export function lastTenantFor(cookieValue: string | null | undefined, userId: string): string | null {
  if (!cookieValue) return null;
  const decoded = decodeURIComponent(cookieValue);
  const separator = decoded.lastIndexOf(".");
  if (separator <= 0) return null;
  const owner = decoded.slice(0, separator);
  const tenantId = decoded.slice(separator + 1);
  return owner === userId && UUID.test(tenantId) ? tenantId : null;
}

/** Cookie options for LAST_TENANT_COOKIE. */
export function lastTenantCookieOptions() {
  return { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/", maxAge: LAST_TENANT_MAX_AGE_SECONDS };
}
