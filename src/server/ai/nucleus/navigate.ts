import "server-only";
import { z } from "zod";
import type { Access } from "@/server/platform/access";
import type { ResolvedEntitlements } from "@/lib/entitlements/types";
import { isActive } from "@/lib/entitlements/resolve";
import { hasFullAccess } from "@/server/identity/full-access";
import { assistantText } from "@/lib/ai/assistant-i18n";
import { findScreen, screenAccess, searchKb, type KbHit, type KbRoute, type KbScreen, type PermissionGroups, type ScreenAccessContext, type ScreenDenial } from "@/lib/ai/kb";
import { resolveScreen } from "@/server/ai/nucleus/app-knowledge";

/**
 * navigate_to_page: resolve a screen from the knowledge base, check the caller against the same rule the menu
 * applies (plan entitlement, console rule, read permission), and answer allowed + route or a localized refusal.
 * The browser moves only on `allowed: true`, through the existing `nucleus:navigate_tab` path (chat `navigate`).
 */

export const navigateArgsSchema = z.object({ target: z.string().trim().min(1).max(200) });

export type NavigationTarget = { tab: string; domain?: string; sub: string; label: string };

export type NavigateDenialReason = ScreenDenial | "not_found";

export type NavigateResult =
  | { allowed: true; screenId: string; title: string; route: KbRoute; navigation: NavigationTarget; messageKey: string; message: string }
  | {
      allowed: false;
      reason: NavigateDenialReason;
      reasonKey: string;
      message: string;
      requiredPermissions: PermissionGroups;
      alternatives: Array<{ screenId: string; title: string }>;
    };

export type NavigateDeps = {
  /** Tenant plan loader; defaults to the cached entitlement service. */
  loadEntitlements?: (access: Access) => Promise<ResolvedEntitlements>;
  locale?: string | null;
};

const MAX_ALTERNATIVES = 3;
const ALTERNATIVE_CANDIDATES = 12;

/** Locale keys (assistant namespace) for each outcome. */
export const NAVIGATE_MESSAGE_KEYS = {
  opened: "volt_nav_opened",
  not_found: "volt_nav_not_found",
  platform_only: "volt_nav_denied_platform_only",
  not_entitled: "volt_nav_denied_not_entitled",
  console_not_permitted: "volt_nav_denied_console_not_permitted",
  missing_permission: "volt_nav_denied_missing_permission",
} as const satisfies Record<"opened" | NavigateDenialReason, string>;

async function defaultEntitlements(access: Access): Promise<ResolvedEntitlements> {
  const { entitlementsFor } = await import("@/server/entitlements/service");
  return entitlementsFor(access);
}

/** Build the access context once per call; the plan is only loaded when a check needs it. */
async function accessContext(access: Access, deps: NavigateDeps, screens: readonly KbScreen[]): Promise<ScreenAccessContext> {
  const fullAccess = hasFullAccess(access.context.permissions);
  const needsPlan = !fullAccess && screens.some((screen) => screen.entitlement);
  const resolved = needsPlan ? await (deps.loadEntitlements ?? defaultEntitlements)(access) : null;
  return {
    permissions: access.context.permissions,
    roles: access.context.roles,
    fullAccess,
    isEntitlementActive: (key) => (resolved ? isActive(resolved, key) : true),
  };
}

const screensOf = (hits: readonly KbHit[]): KbScreen[] => hits.flatMap((hit) => (hit.kind === "screen" ? [hit.item] : []));

function resolveTarget(target: string): KbScreen | undefined {
  return findScreen(target) ?? screensOf(searchKb(target, { kinds: ["screen"], limit: 1, includePlatform: true }))[0];
}

function navigationFor(screen: KbScreen): NavigationTarget {
  const known = resolveScreen(screen.navId);
  if (known) return known;
  return { tab: screen.route.kind === "tab" ? screen.route.tab : screen.navId, domain: screen.domain, sub: screen.navId, label: screen.title };
}

export async function navigateToPage(access: Access, raw: unknown, deps: NavigateDeps = {}): Promise<NavigateResult> {
  const { target } = navigateArgsSchema.parse(raw ?? {});
  const locale = deps.locale ?? null;
  const screen = resolveTarget(target);
  if (!screen) {
    const key = NAVIGATE_MESSAGE_KEYS.not_found;
    return { allowed: false, reason: "not_found", reasonKey: `assistant.${key}`, message: assistantText(locale, key, { target }), requiredPermissions: [], alternatives: [] };
  }

  const candidates = screensOf(searchKb(`${target} ${screen.title}`, { kinds: ["screen"], limit: ALTERNATIVE_CANDIDATES })).filter((candidate) => candidate.id !== screen.id);
  const ctx = await accessContext(access, deps, [screen, ...candidates]);
  const decision = screenAccess(screen, ctx);

  if (decision.allowed === true) {
    const navigation = navigationFor(screen);
    const key = NAVIGATE_MESSAGE_KEYS.opened;
    return { allowed: true, screenId: screen.id, title: screen.title, route: screen.route, navigation, messageKey: `assistant.${key}`, message: assistantText(locale, key, { title: navigation.label }) };
  }

  if (decision.allowed !== false) throw new Error("unreachable: screen access is either allowed or denied");
  const alternatives = candidates
    .filter((candidate) => screenAccess(candidate, ctx).allowed)
    .slice(0, MAX_ALTERNATIVES)
    .map((candidate) => ({ screenId: candidate.id, title: candidate.title }));
  const key = NAVIGATE_MESSAGE_KEYS[decision.reason];
  const permissions = decision.requiredPermissions.map((group) => group.join(" + ")).join(" | ");
  return {
    allowed: false,
    reason: decision.reason,
    reasonKey: `assistant.${key}`,
    message: assistantText(locale, key, { title: screen.title, permissions }),
    requiredPermissions: decision.requiredPermissions,
    alternatives,
  };
}
