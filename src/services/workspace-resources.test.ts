import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { workspaceResources } from "@/server/workspace/manifest";
import { WORKSPACE_SESSION_RESOURCES, WORKSPACE_SHELL_RESOURCES, WORKSPACE_VIEW_RESOURCES } from "./workspace-resources.mjs";

/**
 * Guards the chunked workspace configuration: a module that calls readData() must never run before the resources it
 * reads are loaded. The only ways configuration gets loaded first are the shell boundary (WorkspaceEntry loads
 * WORKSPACE_SHELL_RESOURCES before importing WorkspaceShell) and a view loader
 * `loadWorkspaceResources(WORKSPACE_VIEW_RESOURCES.<view>).then(() => import('<view>'))`. Walks the import graph of
 * src/ from every app entry and checks each reader against what is loaded on the way to it.
 */
const SRC = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const EXTENSIONS = [".ts", ".tsx", ".js", ".jsx", ".mjs"];
const SHELL_ENTRY = "components/WorkspaceEntry.tsx";
const SHELL_MODULE = "components/WorkspaceShell.js";
const ENTRY_FILE = /^app\/(.+\/)?(page|layout|template|loading|error|not-found|default|global-error|global-not-found)\.(tsx|ts|jsx|js)$/;
const IMPORTS = /(?:^|[^\w.])(?:import\s+(?!type\s)(?:[^'"]*?\s+from\s+)?|export\s+(?!type\s)[^'"]*?\s+from\s+)['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const VIEW_LOADER = /loadWorkspaceResources\(\s*WORKSPACE_VIEW_RESOURCES\.(\w+)\s*\)\s*\.then\(\s*\(\)\s*=>\s*import\(\s*['"]([^'"]+)['"]\s*\)\s*\)/g;
const READ_CALL = /\breadData\(\s*(['"]([^'"]+)['"])?/g;

const files: string[] = [];
(function walk(directory: string) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) walk(path);
    else if (EXTENSIONS.includes(extname(entry.name)) && !/\.(test|spec)\.|\.d\.ts$/.test(entry.name)) files.push(relative(SRC, path));
  }
})(SRC);

const source = new Map(files.map((file) => [file, readFileSync(join(SRC, file), "utf8")]));

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/") ? join(SRC, specifier.slice(2)) : specifier.startsWith(".") ? resolve(SRC, dirname(from), specifier) : null;
  if (!base) return null;
  for (const candidate of [base, ...EXTENSIONS.map((ext) => base + ext), ...EXTENSIONS.map((ext) => join(base, `index${ext}`))]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return relative(SRC, candidate);
  }
  return null;
}

/** `loads`: what is loaded before the target runs: the shell set, a view set (by view name), or nothing more. */
type Edge = { readonly to: string; readonly dynamic: boolean; readonly loads: { readonly shell: true } | { readonly view: string } | null };
const edges = new Map<string, Edge[]>();
for (const [file, text] of source) {
  const viewLoads = new Map<string, string>();
  for (const [, view, specifier] of text.matchAll(VIEW_LOADER)) {
    const target = resolveImport(file, specifier);
    if (target) viewLoads.set(target, view);
  }
  const list: Edge[] = [];
  for (const [, staticSpecifier, dynamicSpecifier] of text.matchAll(IMPORTS)) {
    const to = resolveImport(file, staticSpecifier ?? dynamicSpecifier);
    if (!to) continue;
    const dynamic = dynamicSpecifier !== undefined;
    const view = dynamic ? viewLoads.get(to) : undefined;
    list.push({ to, dynamic, loads: file === SHELL_ENTRY && to === SHELL_MODULE ? { shell: true } : view ? { view } : null });
  }
  edges.set(file, list);
}

/** Files that read workspace configuration, with the resources they read (null entries: a non-literal name). */
const readers = new Map<string, (string | null)[]>();
for (const [file, text] of source) {
  if (file === "services/workspace-data.mjs" || !/from\s+['"][^'"]*workspace-data\.mjs['"]/.test(text)) continue;
  const names = [...text.matchAll(READ_CALL)].map((match) => match[2] ?? null);
  if (names.length) readers.set(file, names);
}

type ResourceSets = { readonly shell: readonly string[]; readonly views: Readonly<Record<string, readonly string[]>> };

/** Every reader reachable from an app entry, checked against what is guaranteed to be loaded when it runs. */
function audit(sets: ResourceSets = { shell: WORKSPACE_SHELL_RESOURCES, views: WORKSPACE_VIEW_RESOURCES }) {
  const loadsOf = (edge: Edge): readonly string[] => (edge.loads === null ? [] : "shell" in edge.loads ? sets.shell : sets.views[edge.loads.view] ?? []);
  const gaps: string[] = [];
  const reached = new Set<string>();
  const visited = new Set<string>();
  const visit = (file: string, loaded: ReadonlySet<string>, path: readonly string[]) => {
    const key = `${file}|${[...loaded].sort().join(",")}`;
    if (visited.has(key)) return;
    visited.add(key);
    for (const name of readers.get(file) ?? []) {
      reached.add(file);
      if (name === null) gaps.push(`${file}: readData() with a non-literal resource name`);
      else if (!loaded.has(name)) gaps.push(`${file} reads "${name}" before it is loaded (via ${[...path, file].join(" -> ")})`);
    }
    for (const edge of edges.get(file) ?? []) {
      const loads = loadsOf(edge);
      visit(edge.to, loads.length ? new Set([...loaded, ...loads]) : loaded, [...path, file].slice(-6));
    }
  };
  for (const entry of files.filter((file) => ENTRY_FILE.test(file))) visit(entry, new Set(), []);
  return { gaps: [...new Set(gaps)], reached };
}

describe("workspace configuration chunks", () => {
  it("names only resources the server serves", () => {
    const served = new Set(Object.keys(workspaceResources));
    const declared = [...WORKSPACE_SHELL_RESOURCES, ...WORKSPACE_SESSION_RESOURCES, ...Object.values(WORKSPACE_VIEW_RESOURCES).flat()];
    expect(declared.filter((name) => !served.has(name))).toEqual([]);
  });

  it("puts the shell boundary in front of the workspace shell", () => {
    expect(source.get(SHELL_ENTRY)).toMatch(/resources=\{WORKSPACE_SHELL_RESOURCES\}/);
    expect(edges.get(SHELL_ENTRY)?.some((edge) => edge.to === SHELL_MODULE && edge.dynamic)).toBe(true);
  });

  it("loads every resource a module reads before that module runs", () => {
    const { gaps, reached } = audit();
    expect(gaps).toEqual([]);
    // The walk really reaches the readers (shell modules and both view sets), so an empty gap list means something.
    for (const file of ["lib/navigation-access.js", "components/Workspace/MainWorkspace.js", "lib/demo-workbook-adapter.mjs", "lib/mis-reporting.mjs"]) {
      expect(reached.has(file)).toBe(true);
    }
  });

  it("reports a reader whose resource is left out of every set", () => {
    const withoutCatalog = { shell: WORKSPACE_SHELL_RESOURCES.filter((name) => name !== "navigation.catalog"), views: WORKSPACE_VIEW_RESOURCES };
    expect(audit(withoutCatalog).gaps.some((gap) => gap.startsWith('lib/workspace-navigation.js reads "navigation.catalog"'))).toBe(true);
    const withoutPeople = { shell: WORKSPACE_SHELL_RESOURCES, views: { ...WORKSPACE_VIEW_RESOURCES, people: [] } };
    expect(audit(withoutPeople).gaps.some((gap) => gap.includes('reads "lib.demo-workbook-adapter"'))).toBe(true);
  });

  it("keeps view resources out of the shell download", () => {
    const shell = new Set(WORKSPACE_SHELL_RESOURCES);
    expect(Object.values(WORKSPACE_VIEW_RESOURCES).flat().filter((name) => shell.has(name))).toEqual([]);
  });
});
