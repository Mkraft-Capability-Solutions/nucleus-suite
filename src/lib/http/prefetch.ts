/**
 * Sign-in prefetch: starts the reads every workspace load needs, in parallel, as soon as the user is signed in (at
 * app boot when a session exists, and right after a successful log in). The screens that mount next reuse these
 * answers through the fetch layer (coalesce-fetch.ts: in-flight sharing plus the scoped read cache), so the first
 * page does not wait on a chain of requests. Only same-origin GETs the user is already allowed to make; the server
 * still authorizes every one. Nothing here is cached outside the signed-in scope.
 */
import { cockpitCatalog } from "@/lib/cockpit-catalog";
import { prefetchApi } from "./coalesce-fetch";

/** Shell reads made on every workspace page (header, menus, notifications, company switcher, profile). */
export const SHELL_PREFETCH: readonly string[] = [
  "/api/v1/tenant/entitlements",
  "/api/v1/workspace/bootstrap",
  "/api/v1/operations/profile",
  "/api/v1/notifications",
  "/api/v1/organizations/hierarchy",
  "/api/v1/session/active-entity",
];

type SavedUser = { defaultConsole?: string | null } | null;

function savedUser(): SavedUser {
  try {
    return JSON.parse(window.localStorage.getItem("nucleus_user") || "null") as SavedUser;
  } catch {
    return null;
  }
}

/** The data endpoint of the user's own dashboard (their default console), when the catalog knows it. */
function defaultDashboardEndpoint(user: SavedUser): string | null {
  const code = String(user?.defaultConsole ?? "").toUpperCase();
  if (!code) return null;
  return cockpitCatalog.find((cockpit) => cockpit.code === code)?.endpoint ?? null;
}

let started = false;

/** Starts the sign-in reads once per page load. Safe to call repeatedly. */
export function prefetchAfterSignIn(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  const dashboard = defaultDashboardEndpoint(savedUser());
  for (const path of dashboard ? [dashboard, ...SHELL_PREFETCH] : SHELL_PREFETCH) prefetchApi(path);
  // No workspace configuration here: the workspace page preloads exactly the chunks its shell reads (WorkspaceEntry).
}
