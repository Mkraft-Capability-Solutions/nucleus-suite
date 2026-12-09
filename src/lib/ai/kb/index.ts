import knowledgeBase from "./nucleus_kb.json";
import { canAccessCockpit, cockpitCatalog } from "@/lib/cockpit-catalog";
import type { KbAction, KbApi, KbKind, KbReport, KbScreen, KbWorkflow, NucleusKnowledgeBase, PermissionGroups } from "./types";

export type * from "./types";

/**
 * Typed loader, keyword search and access rules over the generated Nucleus knowledge base. Server code only: the
 * file is large and lists every route, so it must never be imported into a client component.
 */

export const NUCLEUS_KB: NucleusKnowledgeBase = knowledgeBase as unknown as NucleusKnowledgeBase;

const screenIndex = new Map<string, KbScreen>();
for (const screen of NUCLEUS_KB.screens) {
  screenIndex.set(screen.id, screen);
  if (!screenIndex.has(screen.navId)) screenIndex.set(screen.navId, screen);
  if (!screenIndex.has(screen.screen)) screenIndex.set(screen.screen, screen);
}
const actionIndex = new Map(NUCLEUS_KB.actions.map((action) => [action.id, action]));

/** A screen by KB id (`domain/item`), navigation item id, or menu screen id. */
export function findScreen(id: string): KbScreen | undefined {
  const key = id.trim();
  return screenIndex.get(key) ?? screenIndex.get(key.toLowerCase());
}

export function findKbAction(id: string): KbAction | undefined {
  return actionIndex.get(id);
}

/* ------------------------------------------------------------------ search */

export type KbHit =
  | { kind: "screen"; score: number; item: KbScreen }
  | { kind: "api"; score: number; item: KbApi }
  | { kind: "report"; score: number; item: KbReport }
  | { kind: "workflow"; score: number; item: KbWorkflow }
  | { kind: "action"; score: number; item: KbAction };

export type KbSearchOptions = { kinds?: readonly KbKind[]; limit?: number; includePlatform?: boolean };

const DEFAULT_LIMIT = 8;
const MAX_LIMIT = 25;
const WEIGHT = { id: 6, title: 4, keyword: 2, text: 1, phrase: 5 } as const;

const queryTokens = (query: string) => [...new Set(query.toLowerCase().split(/[^a-z0-9]+/).filter((token) => token.length > 1))];

function score(tokens: readonly string[], phrase: string, fields: { id: string; title: string; keywords: readonly string[]; text: string }): number {
  if (tokens.length === 0) return 0;
  const id = fields.id.toLowerCase();
  const title = fields.title.toLowerCase();
  const text = fields.text.toLowerCase();
  const keywords = new Set(fields.keywords.map((k) => k.toLowerCase()));
  let total = 0;
  let matched = 0;
  for (const token of tokens) {
    let hit = 0;
    if (id.includes(token)) hit += WEIGHT.id;
    if (title.includes(token)) hit += WEIGHT.title;
    if (keywords.has(token)) hit += WEIGHT.keyword;
    if (text.includes(token)) hit += WEIGHT.text;
    if (hit > 0) matched += 1;
    total += hit;
  }
  if (matched === 0) return 0;
  if (phrase.length > 2 && title.includes(phrase)) total += WEIGHT.phrase;
  // Favour records that match more of the question, not one frequent word.
  return total * (matched / tokens.length);
}

/** Keyword search, ordered by relevance, over screens, APIs, reports, workflows and actions. Deterministic ordering (relevance, then id). */
export function searchKb(query: string, options: KbSearchOptions = {}): KbHit[] {
  const tokens = queryTokens(query);
  const phrase = query.trim().toLowerCase();
  const kinds = new Set<KbKind>(options.kinds ?? ["screen", "api", "report", "workflow", "action"]);
  const limit = Math.min(Math.max(options.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
  const hits: KbHit[] = [];
  const push = (hit: KbHit) => { if (hit.score > 0) hits.push(hit); };

  if (kinds.has("screen")) {
    for (const item of NUCLEUS_KB.screens) {
      if (item.platformOnly && !options.includePlatform) continue;
      push({ kind: "screen", item, score: score(tokens, phrase, { id: item.navId, title: item.title, keywords: item.keywords, text: item.description }) });
    }
  }
  if (kinds.has("report")) {
    for (const item of NUCLEUS_KB.reports) push({ kind: "report", item, score: score(tokens, phrase, { id: item.ref, title: item.title, keywords: [], text: "" }) });
  }
  if (kinds.has("workflow")) {
    for (const item of NUCLEUS_KB.workflows) push({ kind: "workflow", item, score: score(tokens, phrase, { id: item.id, title: item.name, keywords: item.steps.map((s) => s.key), text: `${item.description} ${item.trigger}` }) });
  }
  if (kinds.has("action")) {
    for (const item of NUCLEUS_KB.actions) push({ kind: "action", item, score: score(tokens, phrase, { id: item.id, title: item.id.replace(/_/g, " "), keywords: item.fields.map((f) => f.name), text: item.summary }) });
  }
  if (kinds.has("api")) {
    for (const item of NUCLEUS_KB.apis) push({ kind: "api", item, score: score(tokens, phrase, { id: item.path, title: item.path.replace(/[/\-[\]]+/g, " "), keywords: [], text: item.module ?? "" }) });
  }

  const idOf = (hit: KbHit) => `${hit.kind}:${hit.item.id}`;
  return hits.sort((a, b) => b.score - a.score || (idOf(a) < idOf(b) ? -1 : 1)).slice(0, limit);
}

/** A compact, model-facing view of a hit (no file paths or internals beyond what the tools need). */
export function describeHit(hit: KbHit): Record<string, unknown> {
  switch (hit.kind) {
    case "screen":
      return { kind: "screen", screenId: hit.item.id, title: hit.item.title, description: hit.item.description, menu: hit.item.menu };
    case "api":
      return { kind: "api", method: hit.item.method, path: hit.item.path, permissions: hit.item.requiredPermissions };
    case "report":
      return { kind: "report", ref: hit.item.ref, title: hit.item.title };
    case "workflow":
      return { kind: "workflow", id: hit.item.id, name: hit.item.name, description: hit.item.description, steps: hit.item.steps.map((s) => s.key) };
    case "action":
      return { kind: "action", actionId: hit.item.id, summary: hit.item.summary, fields: hit.item.fields.map((f) => f.name) };
    default: {
      const unreachable: never = hit;
      throw new Error(`Unhandled knowledge hit ${String(unreachable)}`);
    }
  }
}

/* ------------------------------------------------------------------ access */

export type ScreenAccessContext = {
  permissions: readonly string[];
  roles: readonly string[];
  /** Owner / super_admin: every permission and every module of their own organisation. */
  fullAccess: boolean;
  /** Whether the tenant's plan has the entitlement switched on. */
  isEntitlementActive: (key: string) => boolean;
};

export type ScreenDenial = "platform_only" | "not_entitled" | "console_not_permitted" | "missing_permission";
export type ScreenAccess = { allowed: true } | { allowed: false; reason: ScreenDenial; requiredPermissions: PermissionGroups };

export function holdsAnyGroup(groups: PermissionGroups, permissions: readonly string[]): boolean {
  return groups.length === 0 || groups.some((group) => group.every((permission) => permissions.includes(permission)));
}

/**
 * Server-side twin of the menu's visibility rule (useMenuModel → canViewNavigationItem / isConsoleAllowed):
 * platform screens are for platform operators only; the tenant's plan must include the screen's entitlement;
 * consoles follow the cockpit rule the landing console uses; other screens need one read permission group of the
 * APIs behind them. Full-access roles bypass the plan and permission checks, as requireEntitlement does.
 */
export function screenAccess(screen: KbScreen, ctx: ScreenAccessContext): ScreenAccess {
  const deny = (reason: ScreenDenial): ScreenAccess => ({ allowed: false, reason, requiredPermissions: screen.requiredPermissions });
  if (screen.platformOnly) return deny("platform_only");
  if (ctx.fullAccess) return { allowed: true };
  if (screen.entitlement && !ctx.isEntitlementActive(screen.entitlement)) return deny("not_entitled");
  if (screen.console) {
    const cockpit = cockpitCatalog.find((candidate) => candidate.code === screen.console);
    return cockpit && canAccessCockpit(cockpit, ctx.permissions, ctx.roles) ? { allowed: true } : deny("console_not_permitted");
  }
  return holdsAnyGroup(screen.requiredPermissions, ctx.permissions) ? { allowed: true } : deny("missing_permission");
}
