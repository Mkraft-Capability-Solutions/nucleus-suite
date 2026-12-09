import { createHash } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import navigationCatalog from "@/config/ui/navigation.catalog.json";
import operationalRegistry from "@/config/ui/lib.operational-module-registry.json";
import navigationLocale from "@/locales/en/navigation.json";
import { MENU_IA } from "@/lib/navigation/menu-ia";
import { resolveNavigationTarget } from "@/lib/workspace-view-resolver";
import { workflowOperations, workflowGuides, type WorkflowOperation } from "@/lib/workflow-catalog";
import { flattenCatalog, type CatalogEntry } from "@/lib/entitlements/resolve";
import { entitlementForApiPath, entitlementForNavItem, entitlementForTab, normaliseApiPath } from "@/lib/entitlements/routes";
import { cockpitCatalog } from "@/lib/cockpit-catalog";
import { NUCLEUS_ACTIONS } from "@/lib/ai/nucleus-catalog";
import { approvedPolicyCorpus } from "@/lib/ai/policy-corpus";
import { picklists, type Picklist } from "@/lib/picklists";
import { buildCatalog } from "@/server/modules/workflow/catalog";
import { ROLE_TEMPLATES } from "@/server/identity/role-templates";
import type {
  KbAction,
  KbApi,
  KbGlossaryTerm,
  KbPermission,
  KbPolicy,
  KbReport,
  KbRoute,
  KbScreen,
  KbSop,
  KbWorkflow,
  NucleusKnowledgeBase,
  PermissionGroups,
} from "./types";

/**
 * Deterministic knowledge-base generator. Inputs are code catalogs only; output order is fixed (sorted by id) and the
 * only "version" is a content hash, so the same catalogs always produce a byte-identical file.
 */

export type RouteFile = { file: string; source: string };

type NavItem = { id: string; label?: string; desc?: string; targetTab?: string; platformAdminOnly?: boolean };
type NavDomain = { id: string; label?: string; groups: Array<{ heading?: string; items: NavItem[] }> };
type LocaleScreen = { label?: string; description?: string };
type LocaleMenu = { label?: string; categories?: Record<string, string>; screens?: Record<string, LocaleScreen> };
type OperationalModule = { id: string; formId?: string; screenId?: string };

const HTTP_METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const CONSOLE_ID = /^s(1[01]|[1-9])$/i;
const CODE_PREFIX = /^\s*S(?:1[01]|[1-9])\s*[:\-–]\s*/;
const REPORT_ENTITLEMENT_PREFIX = "analytics.";
const REPORT_API_PREFIXES = ["/api/v1/reports", "/api/v1/analytics", "/api/v1/exports"];

/* ------------------------------------------------------------------ helpers */

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const unique = (values: Iterable<string>) => [...new Set(values)].sort();

function tokens(...texts: Array<string | null | undefined>): string[] {
  return unique(
    texts
      .filter((text): text is string => Boolean(text))
      .flatMap((text) => text.toLowerCase().split(/[^a-z0-9]+/))
      .filter((token) => token.length > 1),
  );
}

/** Canonical form: groups sorted, duplicates dropped; an empty group means "no permission needed" and wins. */
export function normaliseGroups(groups: ReadonlyArray<readonly string[]>): string[][] {
  if (groups.some((group) => group.length === 0)) return [];
  const seen = new Map<string, string[]>();
  for (const group of groups) {
    const sorted = unique(group);
    seen.set(sorted.join("|"), sorted);
  }
  return [...seen.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, group]) => group);
}

const operationGroups = (op: WorkflowOperation): string[][] => [op.permissions, ...(op.permissionAlternatives ?? [])];

/** Segment-wise prefix match where a `[param]` segment in the operation path matches any prefix segment. */
function operationUnderPrefix(opPath: string, prefix: string): { matches: boolean; wildcard: boolean } {
  const op = normaliseApiPath(opPath).split("/").filter(Boolean);
  const pre = prefix.split("/").filter(Boolean);
  if (op.length < pre.length) return { matches: false, wildcard: false };
  let wildcard = false;
  for (let index = 0; index < pre.length; index += 1) {
    if (op[index] === pre[index]) continue;
    if (/^\[.+\]$/.test(op[index]!)) { wildcard = true; continue; }
    return { matches: false, wildcard: false };
  }
  return { matches: true, wildcard };
}

/* ---------------------------------------------------------------- route walk */

/** Every `route.ts` under `src/app/api/v1`, sorted, with its source. */
export function collectRouteFiles(root: string): RouteFile[] {
  const base = path.join(root, "src/app/api/v1");
  const out: RouteFile[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === "route.ts") out.push({ file: path.relative(root, full).split(path.sep).join("/"), source: readFileSync(full, "utf8") });
    }
  };
  walk(base);
  return out;
}

export function exportedMethods(source: string): string[] {
  const found = new Set<string>();
  for (const method of HTTP_METHODS) {
    if (new RegExp(`export\\s+(?:async\\s+)?function\\s+${method}\\b`).test(source)) found.add(method);
    if (new RegExp(`export\\s+const\\s+${method}\\b`).test(source)) found.add(method);
  }
  for (const match of source.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of match[1]!.split(",")) {
      const name = part.trim().split(/\s+as\s+/).pop()?.trim();
      if (name && (HTTP_METHODS as readonly string[]).includes(name)) found.add(name);
    }
  }
  return HTTP_METHODS.filter((method) => found.has(method));
}

const routePath = (file: string) => `/${file.replace(/^src\/app\//, "").replace(/\/route\.ts$/, "")}`;
const pathParameters = (apiPath: string) => [...apiPath.matchAll(/\[(?:\.\.\.)?([^\]]+)\]/g)].map((m) => m[1]!);

function routePattern(apiPath: string): RegExp {
  const body = apiPath
    .split("/")
    .map((segment) => (/^\[\.\.\..+\]$/.test(segment) ? ".+" : /^\[.+\]$/.test(segment) ? "[^/]+" : segment.replace(/[.*+?^${}()|\\]/g, "\\$&")))
    .join("/");
  return new RegExp(`^${body}$`);
}

/* ------------------------------------------------------------------- build */

export function buildKnowledgeBase(routeFiles: readonly RouteFile[]): NucleusKnowledgeBase {
  const operationIndex = new Map(workflowOperations.map((op) => [`${op.method} ${op.path}`, op]));
  const getOperations = workflowOperations.filter((op) => op.method === "GET");
  const entitlementEntries = flattenCatalog();
  const entryByKey = new Map(entitlementEntries.map((entry) => [entry.key, entry]));

  /* APIs: route files, then catalog operations served through a dynamic route file. */
  const apis = new Map<string, KbApi>();
  const routeSet: Array<{ path: string; file: string; methods: string[]; pattern: RegExp }> = [];
  for (const { file, source } of routeFiles) {
    const apiPath = routePath(file);
    const methods = exportedMethods(source);
    routeSet.push({ path: apiPath, file, methods, pattern: routePattern(apiPath) });
    for (const method of methods) apis.set(`${method} ${apiPath}`, apiRecord(method, apiPath, file, operationIndex.get(`${method} ${apiPath}`)));
  }
  for (const op of workflowOperations) {
    const id = `${op.method} ${op.path}`;
    if (apis.has(id)) continue;
    const served = routeSet.find((route) => route.methods.includes(op.method) && route.pattern.test(op.path));
    if (served) apis.set(id, apiRecord(op.method, op.path, served.file, op));
  }

  /* Screens: every MENU_IA item. */
  const navItems = new Map<string, NavItem>();
  for (const domain of (navigationCatalog as { domains: NavDomain[] }).domains) {
    for (const group of domain.groups) for (const item of group.items) navItems.set(`${domain.id}/${item.id}`, item);
  }
  const modules = (operationalRegistry as { modules: OperationalModule[] }).modules;
  const normaliseId = (id: string) => id.toLowerCase().replace(/-/g, "_");
  const isOperationalModule = (id: string) => modules.some((m) => [m.id, m.formId, m.screenId].some((c) => c && normaliseId(c) === normaliseId(id)));
  const localeMenus = (navigationLocale as { menu?: Record<string, LocaleMenu> }).menu ?? {};

  const screenPermissions = (entitlement: string | null, console: string | null): PermissionGroups => {
    if (console) {
      const cockpit = cockpitCatalog.find((c) => c.code === console);
      return cockpit ? normaliseGroups(cockpit.requiredPermissions.length ? cockpit.requiredPermissions.map((p) => [p]) : [[]]) : [];
    }
    const entry = entitlement ? entryByKey.get(entitlement) : undefined;
    if (!entry) return [];
    const prefixes = apiPrefixesFor(entry, entitlementEntries, entryByKey);
    const exact: string[][] = [];
    const wildcard: string[][] = [];
    for (const op of getOperations) {
      for (const prefix of prefixes) {
        const hit = operationUnderPrefix(op.path, prefix);
        if (!hit.matches) continue;
        (hit.wildcard ? wildcard : exact).push(...operationGroups(op));
        break;
      }
    }
    return normaliseGroups(exact.length ? exact : wildcard);
  };

  const screens: KbScreen[] = [];
  for (const menu of MENU_IA) {
    const localeMenu = localeMenus[menu.id] ?? {};
    for (const category of menu.categories) {
      for (const screen of category.screens) {
        const localeScreen = localeMenu.screens?.[screen.id] ?? {};
        for (const ref of screen.items) {
          const item = navItems.get(`${ref.domain}/${ref.id}`) ?? { id: ref.id };
          const console = CONSOLE_ID.test(ref.id) ? ref.id.toUpperCase() : null;
          const target = resolveNavigationTarget(ref.id, { item, isOperationalModule });
          const route: KbRoute = target.kind === "route" ? { kind: "route", href: target.href } : { kind: "tab", tab: target.tab };
          const entitlement = entitlementForNavItem(ref.id) ?? entitlementForTab(item.targetTab) ?? (route.kind === "tab" ? entitlementForTab(route.tab) : null);
          const title = (item.label ?? localeScreen.label ?? ref.id).replace(CODE_PREFIX, "");
          screens.push({
            id: `${ref.domain}/${ref.id}`,
            navId: ref.id,
            domain: ref.domain,
            menu: menu.id,
            category: category.id,
            screen: screen.id,
            titleKey: `navigation.menu.${menu.id}.screens.${screen.id}.label`,
            title,
            description: item.desc ?? localeScreen.description ?? "",
            route,
            entitlement,
            console,
            platformOnly: Boolean(item.platformAdminOnly) || menu.id === "platform",
            requiredPermissions: screenPermissions(entitlement, console),
            keywords: tokens(ref.id, title, item.desc, localeScreen.label, localeScreen.description, localeMenu.label, localeMenu.categories?.[category.id], item.targetTab),
          });
        }
      }
    }
  }
  screens.sort(byId);

  /* Reports: analytics screens and report / analytics / export read APIs. */
  const reports: KbReport[] = [
    ...screens
      .filter((s) => s.entitlement?.startsWith(REPORT_ENTITLEMENT_PREFIX) || /report/.test(s.navId))
      .map((s): KbReport => ({ id: `screen:${s.id}`, kind: "screen", ref: s.id, title: s.title, entitlement: s.entitlement, requiredPermissions: s.requiredPermissions })),
    ...[...apis.values()]
      .filter((api) => api.method === "GET" && REPORT_API_PREFIXES.some((prefix) => api.path === prefix || api.path.startsWith(`${prefix}/`)))
      .map((api): KbReport => ({ id: `api:${api.id}`, kind: "api", ref: api.id, title: api.path, entitlement: api.entitlement, requiredPermissions: api.requiredPermissions })),
  ].sort(byId);

  const workflows: KbWorkflow[] = buildCatalog()
    .map((definition) => ({
      id: definition.code,
      subjectType: definition.subjectType,
      name: definition.name,
      description: definition.description,
      trigger: definition.trigger,
      steps: definition.steps.map((step) => ({ key: step.key, kind: step.kind, slaMinutes: step.slaMinutes })),
    }))
    .sort(byId);

  const actions: KbAction[] = NUCLEUS_ACTIONS.map((action) => {
    const op = operationIndex.get(`${action.method} ${action.path}`);
    return {
      id: action.name,
      method: action.method,
      path: action.path,
      screen: action.screen,
      summary: action.summary,
      requiredPermissions: op ? normaliseGroups(operationGroups(op)) : null,
      fields: action.requiredFields.map((field) => ({ name: field.name, kind: field.kind, optional: Boolean(field.optional), options: field.options ?? [] })),
    };
  }).sort(byId);

  const apiList = [...apis.values()].sort(byId);
  const permissions = permissionMatrix(screens, apiList);

  const glossary: KbGlossaryTerm[] = (Object.values(picklists) as Picklist[])
    .flatMap((list) => list.values.map((entry) => ({ id: `${list.code}.${entry.value}`, term: entry.label, value: entry.value, category: list.name })))
    .sort(byId);
  const sops: KbSop[] = Object.entries(workflowGuides).map(([id, text]) => ({ id, text })).sort(byId);
  const policies: KbPolicy[] = approvedPolicyCorpus
    .map((passage) => ({ id: passage.id, title: passage.title, section: passage.section, text: passage.text, keywords: [...passage.keywords] }))
    .sort(byId);

  const content = { screens, apis: apiList, reports, workflows, actions, permissions, glossary, sops, policies };
  const counts = Object.fromEntries(Object.entries(content).map(([key, list]) => [key, list.length]));
  const contentHash = createHash("sha256").update(JSON.stringify(content)).digest("hex");
  return { contentHash, counts, ...content };
}

function apiRecord(method: string, apiPath: string, file: string, op: WorkflowOperation | undefined): KbApi {
  const guard = entitlementForApiPath(apiPath);
  return {
    id: `${method} ${apiPath}`,
    method,
    path: apiPath,
    file,
    entitlement: guard.kind === "entitlement" ? guard.key : null,
    requiredPermissions: op ? normaliseGroups(operationGroups(op)) : null,
    pathParameters: pathParameters(apiPath),
    module: op?.module ?? null,
  };
}

/** API prefixes that serve an entitlement: its own, else its children's, else its parent's. */
function apiPrefixesFor(entry: CatalogEntry, all: readonly CatalogEntry[], byKey: Map<string, CatalogEntry>): string[] {
  if (entry.api.length) return [...entry.api];
  const children = all.filter((candidate) => candidate.key.startsWith(`${entry.key}.`)).flatMap((candidate) => candidate.api);
  if (children.length) return unique(children);
  const parent = entry.parent ? byKey.get(entry.parent) : undefined;
  return parent ? [...parent.api] : [];
}

/** SQL LIKE (`%`, `_`) against a permission key, as the role templates are applied in the database. */
function likeMatches(pattern: string, key: string): boolean {
  const body = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".");
  return new RegExp(`^${body}$`).test(key);
}

function permissionMatrix(screens: readonly KbScreen[], apis: readonly KbApi[]): KbPermission[] {
  const keys = unique([
    ...screens.flatMap((s) => s.requiredPermissions.flat()),
    ...apis.flatMap((a) => (a.requiredPermissions ?? []).flat()),
    ...cockpitCatalog.flatMap((c) => c.requiredPermissions),
  ]);
  return keys.map((key) => ({
    key,
    roleTemplates: ROLE_TEMPLATES.filter((template) => template.include.some((p) => likeMatches(p, key)) && !template.exclude.some((p) => likeMatches(p, key))).map((t) => t.code).sort(),
    screens: screens.filter((s) => s.requiredPermissions.some((group) => group.includes(key))).length,
    apis: apis.filter((a) => (a.requiredPermissions ?? []).some((group) => group.includes(key))).length,
  }));
}

/** Stable serialisation of the knowledge base (2-space JSON, trailing newline). */
export function serialiseKnowledgeBase(kb: NucleusKnowledgeBase): string {
  return `${JSON.stringify(kb, null, 2)}\n`;
}
