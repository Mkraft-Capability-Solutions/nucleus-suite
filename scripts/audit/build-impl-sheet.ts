/**
 * Rebuilds internal-docs/sheets/Field_Spec_Impl_Path.csv (private, git-ignored) and the page inventory doc.
 * Static analysis of the repo (catalog, real view resolver, MainWorkspace map, view imports, route files, server SQL)
 * plus READ-ONLY row counts for the company with slug `nucleus-suite`. Never writes to the database.
 * Run: npm run audit:impl-sheet
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { config } from "dotenv";
import { Pool } from "pg";
import { resolveWorkspaceTab, WORKSPACE_VIEW_TABS } from "../../src/lib/workspace-view-resolver";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const ROOT = resolve(__dirname, "../..");
const SHEET = join(ROOT, "internal-docs/sheets/Field_Spec_Impl_Path.csv");
const BACKUP = join(ROOT, "internal-docs/sheets/Field_Spec_Impl_Path.before-rebuild.csv");
const SPEC = join(ROOT, "internal-docs/sheets/parsed_forms_spec.json");
const DOC = join(ROOT, "docs/architecture/hld/functional-reference/NEW_PAGE-IMPL-INVENTORY.md");
const COMPANY_SLUG = "nucleus-suite";
const COLUMNS = ["Form ID", "Form Name", "Module Spec", "Screen ID", "Field Count", "Primary Persona", "Operational Domain",
  "Sidebar Submenu Group", "Submenu Item Label", "Full Location Path", "Target Module ID", "CRUD API Endpoint", "Workday Equivalent",
  "Impl Status (2026-11-29)", "API check", "Menu check", "Data in Nucleus company", "Not verified", "Row Type", "Nav Item ID",
  "Target Tab", "View Component", "View Source File", "APIs used by view", "Platform only"] as const;
type Col = (typeof COLUMNS)[number];
type Row = Record<Col, string>;

type SpecField = { key: string };
type SpecForm = { form_id: string; form_name: string; module: string; screen_id: string; fields: SpecField[] };
type CatItem = { id: string; label: string; targetTab?: string; desc?: string; tag?: string; href?: string; platformAdminOnly?: boolean };
type RegModule = { id: string; screenId?: string; formId?: string; title: string; primary?: string; fields?: unknown[]; columns?: string[] };
type Flat = { item: CatItem; domainId: string; domainLabel: string; group: string; pageId: string; seq: number };

const readJson = <T>(p: string): T => JSON.parse(readFileSync(join(ROOT, p), "utf8")) as T;
const read = (p: string): string => (existsSync(p) ? readFileSync(p, "utf8") : "");

// ---------- CSV ----------
function parseCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ""; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n") { row.push(cell); rows.push(row); row = []; cell = ""; }
    else if (c !== "\r") cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const esc = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

// ---------- file walking / imports ----------
function walk(dir: string, accept: (f: string) => boolean, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name); const s = statSync(p);
    if (s.isDirectory()) walk(p, accept, out); else if (accept(p)) out.push(p);
  }
  return out;
}
const EXT = [".tsx", ".ts", ".js", ".jsx", ".mjs"];
function resolveSpec(spec: string, from: string): string | null {
  let base: string;
  if (spec.startsWith("@/")) base = join(ROOT, "src", spec.slice(2));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null;
  if (existsSync(base) && statSync(base).isFile()) return base;
  for (const e of EXT) if (existsSync(base + e)) return base + e;
  for (const e of EXT) if (existsSync(join(base, "index" + e))) return join(base, "index" + e);
  return null;
}
function importsOf(file: string): string[] {
  const out: string[] = [];
  const re = /(?:from\s+|import\s*\(\s*|import\s+)["']([^"']+)["']/g;
  const text = read(file);
  for (let m = re.exec(text); m; m = re.exec(text)) { const r = resolveSpec(m[1], file); if (r) out.push(r); }
  return out;
}
const SKIP_IMPORT = /(\.css|\.test\.|\/context\/|\/locales\/|\.json)/;
function closure(file: string, depth: number, scope: (f: string) => boolean): string[] {
  const seen = new Set<string>([file]); let frontier = [file];
  for (let d = 0; d < depth; d++) {
    const next: string[] = [];
    for (const f of frontier) for (const i of importsOf(f)) if (!seen.has(i) && scope(i) && !SKIP_IMPORT.test(i)) { seen.add(i); next.push(i); }
    frontier = next;
  }
  return [...seen];
}
const viewScope = (f: string): boolean => /\/src\/(components|modules|lib|hooks|services)\//.test(f);

// ---------- API paths / routes ----------
function normPath(raw: string): string {
  let p = raw.replace(/\$\{[^}]*\}/g, "[p]").replace(/\$\{.*$/, "").split("?")[0].replace(/\/:[A-Za-z_]+/g, "/[p]").replace(/\/+$/, "");
  p = p.replace(/[`'"),;\s].*$/, "").replace(/\/+$/, "");
  return p;
}
function apiPathsIn(files: string[]): string[] {
  const set = new Set<string>();
  for (const f of files) {
    const text = read(f);
    for (const m of text.matchAll(/["'`](\/api\/v1\/[^"'`\s]*)/g)) { const p = normPath(m[1]); if (p.split("/").length >= 4 && !p.includes("*")) set.add(p); }
  }
  return [...set].sort();
}
type Route = { segs: string[]; file: string; methods: string[] };
function loadRoutes(): Route[] {
  const base = join(ROOT, "src/app/api");
  return walk(base, (f) => /\/route\.(ts|js)$/.test(f)).map((file) => {
    const segs = ["api", ...relative(base, dirname(file)).split("/").filter(Boolean)].filter((s) => !/^\(.*\)$/.test(s));
    const text = read(file);
    const methods = new Set<string>();
    for (const m of text.matchAll(/export\s+(?:async\s+)?(?:function|const)\s+(GET|POST|PUT|PATCH|DELETE)\b/g)) methods.add(m[1]);
    for (const m of text.matchAll(/export\s*\{([^}]*)\}/g)) for (const n of m[1].split(",")) { const k = n.trim().split(/\s+as\s+/).pop() ?? ""; if (/^(GET|POST|PUT|PATCH|DELETE)$/.test(k)) methods.add(k); }
    return { segs, file, methods: [...methods] };
  });
}
function matchRoute(path: string, routes: Route[]): Route | undefined {
  const segs = path.split("/").filter(Boolean);
  return routes.find((r) => r.segs.length === segs.length && r.segs.every((s, i) => {
    const c = segs[i];
    return s === c || /^\[.*\]$/.test(s) || c === "[p]" || /^\[.*\]$/.test(c);
  }));
}

// ---------- tables ----------
const INFRA = new Set(["tenants", "audit_log", "audit_events", "audit_event", "idempotency_keys", "idempotency_key", "outbox", "outbox_events", "sessions",
  "memberships", "users", "roles", "role_permissions", "permissions", "feature_flags", "system_configuration_values", "user_preferences", "notifications"]);
function serverFilesFor(routeFile: string): string[] {
  return closure(routeFile, 2, (f) => /\/src\/server\//.test(f));
}
function tablesFor(files: string[], known: Set<string>): string[] {
  const count = new Map<string, number>();
  for (const f of files) {
    const text = read(f);
    for (const m of text.matchAll(/\b(?:from|join|into|update)\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?/gi)) {
      const t = m[1].toLowerCase();
      if (known.has(t) && !INFRA.has(t)) count.set(t, (count.get(t) ?? 0) + 1);
    }
  }
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
}

// ---------- MainWorkspace tab -> component ----------
function parseMainWorkspace(): { tabToComps: Map<string, string[]>; compFile: Map<string, string>; dashboard: Map<string, string>; platformTabs: Set<string> } {
  const file = join(ROOT, "src/components/Workspace/MainWorkspace.js");
  const text = read(file); const lines = text.split("\n");
  const compFile = new Map<string, string>();
  for (const m of text.matchAll(/const\s+(\w+)\s*=\s*dynamic\(\(\)\s*=>\s*import\(['"]([^'"]+)['"]\)/g)) { const r = resolveSpec(m[2], file); if (r) compFile.set(m[1], r); }
  for (const m of text.matchAll(/^import\s+(\w+)\s+from\s+['"]([^'"]+)['"]/gm)) { const r = resolveSpec(m[2], file); if (r && !compFile.has(m[1])) compFile.set(m[1], r); }
  const tabToComps = new Map<string, string[]>();
  const dashboard = new Map<string, string>();
  for (let i = 0; i < lines.length; i++) {
    const dm = /activeDashboardScreen === '(S\d+)' && <(\w+)/.exec(lines[i]);
    if (dm) dashboard.set(dm[1].toLowerCase(), dm[2]);
    const tm = [...lines[i].matchAll(/activeTab === '([\w-]+)'/g)].map((m) => m[1]);
    if (!tm.length || /!isRenderableTab/.test(lines[i])) continue;
    const comps: string[] = [];
    for (let j = i; j < Math.min(lines.length, i + 14); j++) {
      if (j > i && (/\{\/\*\s*Module/.test(lines[j]) || /^\s*\{?\(?activeTab ===/.test(lines[j]))) break;
      for (const m of lines[j].matchAll(/<([A-Z]\w+)/g)) if (!["RoleProtected", "React"].includes(m[1]) && compFile.has(m[1]) && !comps.includes(m[1])) comps.push(m[1]);
    }
    for (const t of tm) tabToComps.set(t, [...new Set([...(tabToComps.get(t) ?? []), ...comps])]);
  }
  const platformTabs = new Set(["demo_data", "platform_companies", "platform_company_users", "platform_master_data"]);
  return { tabToComps, compFile, dashboard, platformTabs };
}

// ---------- field / column counting ----------
const FIELD_RE = /<input\b|<select\b|<textarea\b|<TextField\b|<Select\b|<DatePicker\b/g;
const COLUMN_RE = /<th[\s>]|headerName\s*:|\bheader\s*:|<TableCell\b/g;
function countView(files: string[]): string {
  const text = files.map(read).join("\n");
  const fields = (text.match(FIELD_RE) ?? []).length;
  if (fields > 0) return `${fields} (form controls)`;
  const cols = (text.match(COLUMN_RE) ?? []).length;
  if (cols > 0) return `${cols} (columns)`;
  return "n/a (view has no form controls or tables)";
}

function dom3(id: string): string {
  const w = id.split("_");
  if (w.length >= 3) return w.map((x) => x[0]).join("").slice(0, 3).toUpperCase();
  if (w.length === 2) return (w[0][0] + w[1].slice(0, 2)).toUpperCase();
  return id.slice(0, 3).toUpperCase();
}
function grp3(h: string, used: Set<string>): string {
  const word = (h.split(/[\s&]+/).find(Boolean) ?? h).toUpperCase().replace(/[^A-Z]/g, "");
  let code = (word[0] + word.slice(1).replace(/[AEIOU]/g, "")).slice(0, 3).padEnd(3, "X");
  let n = 2; while (used.has(code)) code = (word.slice(0, 2) + n++).slice(0, 3);
  used.add(code); return code;
}

// ---------- Workday names (domain knowledge) for pages without a spec form ----------
const WORKDAY: Array<[RegExp, string]> = [
  [/dashboard|command|console|cockpit|home|executive/, "Workday: Dashboards and Worklets (Home)"],
  [/people|person|directory|employee/, "Workday: View Worker Profile / Hire Employee"],
  [/legal_entity|entities/, "Workday: Create Company"], [/location/, "Workday: Create Location"],
  [/org|position|team|assignment|sanctioned/, "Workday: Create Supervisory Organization / Create Position"],
  [/leave|comp_off/, "Workday: Request Time Off"], [/attendance|check_in|shift|roster|gate|overtime|punch/, "Workday: Enter Time / Manage Work Schedules"],
  [/payroll|payslip|salary|pay_/, "Workday: Run Payroll / View Payslips"], [/loan|advance|claim|reimburse|expense/, "Workday: Create Expense Report / Request Loan"],
  [/fnf|full_and_final|exit|resign|clearance/, "Workday: Terminate Employee"], [/onboard|joining|induction|probation/, "Workday: Onboard New Hire"],
  [/requisition|ats|recruit|candidate|offer|interview|referral/, "Workday: Create Job Requisition / Manage Candidates"],
  [/perform|goal|okr|succession|talent|recognition|skill/, "Workday: Performance Review / Talent Review"], [/learn/, "Workday: Workday Learning"],
  [/compens|bonus|benefit/, "Workday: Request Compensation Change"], [/tax|statutory|compliance|obligation|filing/, "Workday: Payroll Statutory Reporting"],
  [/document|letter|vault/, "Workday: Manage Worker Documents / Generate Letters"], [/help|ticket|case/, "Workday: Case Management"],
  [/integration|sync|api|gl_mapping|accounting/, "Workday: Integration Cloud / Create Accounting Journals"], [/access|role|security|platform/, "Workday: Assign Roles / Security Configuration"],
  [/report|analytics|insight|ai/, "Workday: Custom Reports / Workday Prism Analytics"], [/contract|contractor/, "Workday: Contingent Worker Management"],
  [/workflow|inbox|approval/, "Workday: My Tasks (Inbox) / Business Process Approvals"],
];
const workdayFor = (id: string, label: string): string => WORKDAY.find(([re]) => re.test(`${id} ${label}`.toLowerCase()))?.[1] ?? "Workday: Custom Report / Related Task (no direct equivalent)";

// ---------- DB ----------
type TableInfo = { hasTenant: boolean };
async function loadDb(pool: Pool | null): Promise<{ tables: Map<string, TableInfo>; tenantId: string | null; note: string }> {
  if (!pool) return { tables: new Map(), tenantId: null, note: "database unreachable (no MIGRATION_DATABASE_URL)" };
  const c = await pool.connect();
  try {
    await c.query("begin transaction read only");
    const cols = await c.query<{ table_name: string; column_name: string }>("select table_name, column_name from information_schema.columns where table_schema='public'");
    const tables = new Map<string, TableInfo>();
    for (const r of cols.rows) { const t = tables.get(r.table_name) ?? { hasTenant: false }; if (r.column_name === "tenant_id") t.hasTenant = true; tables.set(r.table_name, t); }
    const t = await c.query<{ id: string }>("select id from tenants where slug = $1", [COMPANY_SLUG]);
    await c.query("rollback");
    return { tables, tenantId: t.rows[0]?.id ?? null, note: "" };
  } finally { c.release(); }
}
async function countRows(pool: Pool, table: string, hasTenant: boolean, tenantId: string): Promise<string> {
  const c = await pool.connect();
  try {
    await c.query("begin transaction read only");
    const q = hasTenant ? `select count(*)::int n from "${table}" where tenant_id = $1` : `select count(*)::int n from "${table}"`;
    const r = await c.query<{ n: number }>(q, hasTenant ? [tenantId] : []);
    await c.query("rollback");
    return `${table}: ${r.rows[0].n} rows${hasTenant ? "" : " (table has no tenant column; total)"}`;
  } catch (e) {
    return `${table}: count failed (${e instanceof Error ? e.message.slice(0, 40) : "error"})`;
  } finally { c.release(); }
}

// ---------- main ----------
async function main(): Promise<void> {
  const spec = readJson<Record<string, SpecForm>>("internal-docs/sheets/parsed_forms_spec.json");
  const catalog = readJson<{ domains: Array<{ id: string; label: string; groups: Array<{ heading: string; items: CatItem[] }> }> }>("src/config/ui/navigation.catalog.json");
  const registry = readJson<{ modules: RegModule[] }>("src/config/ui/lib.operational-module-registry.json").modules;
  const regById = new Map(registry.map((m) => [m.id, m]));
  const formToModule = new Map<string, RegModule>();
  for (const m of registry) { if (m.formId) formToModule.set(m.formId, m); }
  const screenToModule = new Map(registry.filter((m) => m.screenId).map((m) => [m.screenId as string, m]));

  // Prior sheet (seed for persona / Workday of spec forms only).
  const old = new Map<string, Record<string, string>>();
  if (existsSync(BACKUP)) {
    const t = parseCsv(read(BACKUP)); const head = t[0];
    for (const r of t.slice(1)) if (r[0]) old.set(r[0], Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
  }

  const flat: Flat[] = [];
  for (const d of catalog.domains) {
    const dc = dom3(d.id); const used = new Set<string>();
    for (const g of d.groups) {
      const gc = grp3(g.heading, used); let n = 0;
      for (const item of g.items) { n++; flat.push({ item, domainId: d.id, domainLabel: d.label, group: g.heading, pageId: `PGE-${dc}-${gc}-${String(n).padStart(2, "0")}`, seq: flat.length + 1 }); }
    }
  }

  const ws = parseMainWorkspace();
  const routes = loadRoutes();
  const placeholders = new Map<string, Set<string>>(); // view file -> sub-feature ids rendering SubScreenPending
  for (const f of walk(join(ROOT, "src/components/Workspace"), (x) => /View\.tsx$/.test(x))) {
    const ids = new Set<string>();
    for (const line of read(f).split("\n")) if (/<SubScreenPending/.test(line)) for (const m of line.matchAll(/"([a-z_]+)"/g)) ids.add(m[1]);
    if (ids.size) placeholders.set(f, ids);
  }
  const opIds = new Set(registry.map((m) => m.id));
  const isOp = (id: string): boolean => opIds.has(id);

  const dbUrl = process.env.MIGRATION_DATABASE_URL;
  const pool = dbUrl ? new Pool({ connectionString: dbUrl, max: 1 }) : null;
  const db = await loadDb(pool);
  const known = new Set(db.tables.keys());

  let opStore: ((id: string) => { table?: string }) | null = null;
  try { opStore = (await import("../../src/server/ops-modules/module-store")).resolveModuleStore as never; } catch { opStore = null; }

  const rowCache = new Map<string, string>();
  const dataFor = async (tables: string[]): Promise<{ text: string; rows: number | null }> => {
    if (!pool || !db.tenantId) return { text: `n/a (${db.note || "company not found"})`, rows: null };
    if (!tables.length) return { text: "n/a (no table)", rows: null };
    const parts: string[] = []; let total = 0;
    for (const t of tables.slice(0, 2)) {
      let s = rowCache.get(t);
      if (!s) { s = await countRows(pool, t, db.tables.get(t)?.hasTenant ?? false, db.tenantId); rowCache.set(t, s); }
      parts.push(s); total += Number(/: (\d+) rows/.exec(s)?.[1] ?? 0);
    }
    return { text: parts.join("; "), rows: total };
  };

  type Analysis = { tab: string; comps: string[]; viewFile: string; apis: string[]; primary: string; apiCheck: string; missing: string[]; tables: string[]; data: string; dataRows: number | null; fieldCount: string; placeholder: boolean; viewMissing: boolean };
  const analyse = async (id: string, tab: string, forceOp: boolean, item?: CatItem, hintApi?: string): Promise<Analysis> => {
    const op = forceOp || (isOp(tab) && !WORKSPACE_VIEW_TABS.includes(tab as never));
    let comps: string[] = []; let viewFiles: string[] = []; let viewMissing = false;
    if (op) { comps = ["OperationalModuleView"]; viewFiles = [ws.compFile.get("OperationalModuleView") as string]; }
    else if (/^s\d+$/.test(id) && ws.dashboard.has(id)) { comps = [ws.dashboard.get(id) as string]; viewFiles = [ws.compFile.get(comps[0]) as string]; }
    else {
      comps = ws.tabToComps.get(tab) ?? [];
      viewFiles = comps.map((c) => ws.compFile.get(c)).filter((x): x is string => Boolean(x));
      if (!viewFiles.length) viewMissing = true;
    }
    const files = [...new Set(viewFiles.flatMap((f) => closure(f, 2, viewScope)))];
    let apis = apiPathsIn(files);
    if (op) apis = [`/api/v1/ops/modules/${id}/records`, ...apis.filter((a) => !a.startsWith("/api/v1/ops/modules/")), ];
    const missing: string[] = []; const parts: string[] = []; const routeFiles: string[] = [];
    for (const a of apis) {
      const r = matchRoute(a, routes);
      if (!r) { missing.push(a); continue; }
      routeFiles.push(r.file); parts.push(`${a}[${r.methods.join("/") || "?"}]`);
    }
    const apiCheck = !apis.length ? "n/a (view calls no API)" : missing.length ? `${apis.length - missing.length}/${apis.length} routes exist; missing: ${missing.join(" ")}` : `${apis.length}/${apis.length} routes exist (${parts.slice(0, 6).join(" ")}${parts.length > 6 ? " ..." : ""})`;
    // primary API
    const toks = id.split("_").filter((t) => t.length > 3);
    const existing = apis.filter((a) => !missing.includes(a));
    const primary = op ? `/api/v1/ops/modules/${id}/records` : (hintApi && apis.includes(hintApi) ? hintApi : existing.find((a) => toks.some((t) => a.includes(t.replace(/s$/, "")))) ?? existing[0] ?? apis[0] ?? "n/a (view calls no API)");
    // table
    let tables: string[] = [];
    if (op && opStore) { try { const s = opStore(id); if (s.table) tables = [s.table.replace(/^.*\./, "")]; } catch { /* no store */ } }
    if (!tables.length) {
      const pr = matchRoute(primary, routes);
      const srv = pr ? serverFilesFor(pr.file) : [];
      tables = tablesFor(srv, known);
      if (!tables.length) { const all = [...new Set(routeFiles.flatMap(serverFilesFor))]; tables = tablesFor(all, known).slice(0, 1); }
    }
    tables = tables.filter((t) => known.has(t) || !known.size);
    const d = await dataFor(tables);
    const reg = regById.get(id);
    const fieldCount = op && reg ? (reg.fields?.length ? `${reg.fields.length} (form)` : reg.columns?.length ? `${reg.columns.length} (columns)` : countView(files)) : countView(files);
    const ph = viewFiles.some((f) => placeholders.get(f)?.has(id)) || (item ? false : false);
    return { tab, comps, viewFile: viewFiles.map((f) => relative(ROOT, f)).join(" | "), apis, primary, apiCheck, missing, tables, data: d.text, dataRows: d.rows, fieldCount, placeholder: ph, viewMissing };
  };
  const status = (a: Analysis): string => {
    if (a.placeholder) return "Placeholder (being built)";
    if (a.viewMissing) return "Missing view";
    const gaps: string[] = [];
    if (!a.apis.length) gaps.push("view calls no API");
    if (a.missing.length) gaps.push(`${a.missing.length} API route(s) missing`);
    if (a.dataRows === 0) gaps.push("no data rows for Nucleus company");
    return gaps.length ? `Partial (${gaps.join("; ")})` : "Implemented";
  };
  const NV = "On-screen render; per-role RBAC";

  const rows: Row[] = []; const statusCount = new Map<string, number>();
  const noApi: string[] = []; const missingApi = new Map<string, string[]>();
  const record = (r: Row, a: Analysis, label: string): void => {
    const k = r["Impl Status (2026-11-29)"].replace(/\s*\(.*$/, ""); statusCount.set(k, (statusCount.get(k) ?? 0) + 1);
    if (!a.apis.length && !a.viewMissing) noApi.push(`${label} (${r["Nav Item ID"]})`);
    for (const m of a.missing) missingApi.set(m, [...(missingApi.get(m) ?? []), r["Nav Item ID"]]);
  };
  const byItem = new Map<string, Flat>(flat.map((f) => [f.item.id, f]));
  const tabOf = (f: Flat): string => resolveWorkspaceTab(f.item.id, { item: f.item, isOperationalModule: isOp });

  // A. Spec forms
  const formKeys = Object.keys(spec);
  for (const key of formKeys) {
    const f = spec[key]; const o = old.get(f.form_id) ?? {};
    const mod = formToModule.get(f.form_id) ?? screenToModule.get(f.screen_id);
    const nav = mod ? byItem.get(mod.id) : undefined;
    const tab = nav ? tabOf(nav) : "n/a (no catalog item)";
    const a = nav ? await analyse(nav.item.id, tab, tab === nav.item.id && isOp(nav.item.id), nav.item, o["CRUD API Endpoint"]) : null;
    const wd = o["Workday Equivalent"] || workdayFor(mod?.id ?? f.form_id, f.form_name);
    const platformOnly = Boolean(nav?.item.platformAdminOnly) || /^PLT/.test(f.form_id.replace("FRM-", "")) ? "Yes (platform/tenant admin module)" : "No";
    const r = blank();
    Object.assign(r, {
      "Form ID": f.form_id, "Form Name": f.form_name, "Module Spec": f.module, "Screen ID": f.screen_id, "Field Count": `${f.fields.length} (spec form)`,
      "Primary Persona": o["Primary Persona"] || (nav?.item.tag ?? "n/a (not recorded in spec)"), "Operational Domain": nav?.domainLabel ?? "n/a (no menu item)",
      "Sidebar Submenu Group": nav?.group ?? "n/a (no menu item)", "Submenu Item Label": nav?.item.label ?? "n/a (no menu item)",
      "Full Location Path": nav ? `${nav.domainLabel} > ${nav.group} > ${nav.item.label} (${f.screen_id})` : "n/a (no menu item)",
      "Target Module ID": mod?.id ?? "n/a (no operational module)", "CRUD API Endpoint": a?.primary ?? "n/a (no view)", "Workday Equivalent": wd,
      "Impl Status (2026-11-29)": a ? status(a) : "Missing view", "API check": a?.apiCheck ?? "n/a (no view)",
      "Menu check": nav ? `In menu (${nav.pageId})` : "Not in menu", "Data in Nucleus company": a?.data ?? "n/a (no view)", "Not verified": NV,
      "Row Type": "Form (spec)", "Nav Item ID": nav?.item.id ?? "n/a (no menu item)", "Target Tab": a?.tab ?? "n/a (no view)",
      "View Component": a?.comps.join(" | ") || "n/a (no view)", "View Source File": a?.viewFile || "n/a (no view)",
      "APIs used by view": a?.apis.join(" ") || "n/a (view calls no API)", "Platform only": platformOnly,
    });
    rows.push(r); if (a) record(r, a, f.form_name); else { statusCount.set("Missing view", (statusCount.get("Missing view") ?? 0) + 1); }
  }

  // B. Menu pages
  const pageStatus: Array<{ id: string; label: string; status: string }> = [];
  for (const fl of flat) {
    const it = fl.item; const tab = tabOf(fl); const mod = regById.get(it.id);
    const a = await analyse(it.id, tab, tab === it.id && isOp(it.id), it);
    const form = mod?.formId && spec[mod.formId] ? spec[mod.formId] : undefined;
    const platformOnly = it.platformAdminOnly || /^platform|^demo_data/.test(it.id) ? "Yes" : "No";
    const r = blank();
    Object.assign(r, {
      "Form ID": form?.form_id ?? fl.pageId, "Form Name": form?.form_name ?? it.label, "Module Spec": form?.module ?? "n/a (no spec form; page only)",
      "Screen ID": mod?.screenId ?? `SCR-${fl.pageId.slice(0, 3)}-${String(fl.seq).padStart(3, "0")}`.replace("SCR-PGE-", "SCR-PGE-"),
      "Field Count": a.fieldCount, "Primary Persona": it.tag ? `${it.tag} (catalog tag)` : "n/a (no persona tag in catalog)",
      "Operational Domain": fl.domainLabel, "Sidebar Submenu Group": fl.group, "Submenu Item Label": it.label,
      "Full Location Path": `${fl.domainLabel} > ${fl.group} > ${it.label}`, "Target Module ID": mod ? mod.id : tab,
      "CRUD API Endpoint": a.primary, "Workday Equivalent": workdayFor(it.id, it.label), "Impl Status (2026-11-29)": status(a), "API check": a.apiCheck,
      "Menu check": `In menu (${fl.pageId})`, "Data in Nucleus company": a.data, "Not verified": NV, "Row Type": "Menu page", "Nav Item ID": it.id,
      "Target Tab": a.tab, "View Component": a.comps.join(" | ") || "n/a (no view component)", "View Source File": a.viewFile || "n/a (no view component)",
      "APIs used by view": a.apis.join(" ") || "n/a (view calls no API)", "Platform only": platformOnly,
    });
    rows.push(r); record(r, a, it.label); pageStatus.push({ id: it.id, label: it.label, status: r["Impl Status (2026-11-29)"] });
  }

  // C. In-shell screens not in the catalog
  const catalogTabs = new Set(flat.map(tabOf));
  const shellTabs = WORKSPACE_VIEW_TABS.filter((t) => !catalogTabs.has(t) && !byItem.has(t));
  let n = 0;
  const shellLabel = (s: string): string => s.replace(/[_-]/g, " ").replace(/^./, (c) => c.toUpperCase());
  for (const tab of shellTabs) {
    n++;
    const a = await analyse(tab, tab, false);
    const plat = ws.platformTabs.has(tab) || tab.startsWith("platform");
    const r = shellRow(`SHELL-${String(n).padStart(2, "0")}`, shellLabel(tab), `Workspace tab "${tab}" (not in catalog)`, tab, a, "In-shell screen", plat ? "Yes" : "No", workdayFor(tab, tab));
    rows.push(r); record(r, a, tab);
  }
  const routePages = walk(join(ROOT, "src/app/(suite)"), (f) => /\/page\.(tsx|js)$/.test(f) && /\/(platform|\(workspace\))\//.test(f));
  for (const pf of routePages) {
    n++;
    const rel = relative(join(ROOT, "src/app/(suite)"), dirname(pf)).replace(/\([^)]*\)\/?/g, "").replace(/\/$/, "") || "/";
    const files = closure(pf, 2, viewScope); const apis = apiPathsIn(files);
    const missing = apis.filter((p) => !matchRoute(p, routes));
    const a: Analysis = {
      tab: `route /${rel}`, comps: [pf.split("/").slice(-2)[0] === "(console)" ? "PlatformConsole route page" : `${rel} route page`], viewFile: relative(ROOT, pf), apis,
      primary: apis[0] ?? "n/a (view calls no API)", apiCheck: !apis.length ? "n/a (view calls no API)" : missing.length ? `${apis.length - missing.length}/${apis.length} routes exist; missing: ${missing.join(" ")}` : `${apis.length}/${apis.length} routes exist`,
      missing, tables: [], data: "n/a (route page; data counted on its tab/module)", dataRows: null, fieldCount: countView(files), placeholder: false, viewMissing: false,
    };
    const plat = /platform/.test(rel) ? "Yes" : "No";
    const r = shellRow(`SHELL-${String(n).padStart(2, "0")}`, shellLabel(rel.replace(/\//g, " ")), `Route /${rel} (not in catalog)`, `route:/${rel}`, a, "In-shell screen", plat, workdayFor(rel, rel));
    rows.push(r); record(r, a, `/${rel}`);
  }

  function blank(): Row { return Object.fromEntries(COLUMNS.map((c) => [c, ""])) as Row; }
  function shellRow(id: string, label: string, path: string, navId: string, a: Analysis, type: string, plat: string, wd: string): Row {
    const r = blank();
    Object.assign(r, {
      "Form ID": id, "Form Name": label, "Module Spec": "n/a (no spec form; shell screen)", "Screen ID": `SCR-${id}`, "Field Count": a.fieldCount,
      "Primary Persona": plat === "Yes" ? "Platform operator" : "All authenticated roles", "Operational Domain": plat === "Yes" ? "Platform console" : "Shell",
      "Sidebar Submenu Group": "n/a (not in sidebar catalog)", "Submenu Item Label": "n/a (not in sidebar catalog)", "Full Location Path": path,
      "Target Module ID": navId.replace(/^route:/, ""), "CRUD API Endpoint": a.primary, "Workday Equivalent": wd, "Impl Status (2026-11-29)": status(a),
      "API check": a.apiCheck, "Menu check": "Not in menu (shell/route entry)", "Data in Nucleus company": a.data, "Not verified": NV, "Row Type": type,
      "Nav Item ID": navId.replace(/^route:/, ""), "Target Tab": a.tab, "View Component": a.comps.join(" | ") || "n/a (no view component)",
      "View Source File": a.viewFile || "n/a (no view component)", "APIs used by view": a.apis.join(" ") || "n/a (view calls no API)", "Platform only": plat,
    });
    return r;
  }

  // sanity: nothing blank, no em dash
  for (const r of rows) for (const c of COLUMNS) if (!r[c] || r[c] === "—") r[c] = "n/a (not applicable)";
  writeFileSync(SHEET, [COLUMNS.map(esc).join(","), ...rows.map((r) => COLUMNS.map((c) => esc(r[c])).join(","))].join("\n") + "\n");

  // summary
  const counts = [...statusCount.entries()].sort();
  const noApiU = [...new Set(noApi)]; const missU = [...missingApi.entries()].sort();
  const summary = [
    `Rows: ${rows.length} (spec forms ${formKeys.length}, menu pages ${flat.length}, in-shell ${rows.length - formKeys.length - flat.length})`,
    `Status: ${counts.map(([k, v]) => `${k} ${v}`).join(", ")}`,
    `Pages/forms whose views call no API: ${noApiU.length}`, `API paths referenced but missing a route: ${missU.length}`,
  ];
  console.info(summary.join("\n"));
  const doc = `---
title: Page and Form Implementation Inventory
status: generated
owner: platform-architecture
last_reviewed: 2026-11-29
related: [NEW_NAVIGATION-INVENTORY.md, NEW_FORM-ENDPOINT-MATRIX.md, NEW_PAGE-DATA-AUDIT.md]
---

# Page and Form Implementation Inventory

Generated by \`npm run audit:impl-sheet\` (\`scripts/audit/build-impl-sheet.ts\`); do not edit by hand. The full 25-column sheet is the private
\`internal-docs/sheets/Field_Spec_Impl_Path.csv\`. Method: catalog items resolved with \`src/lib/workspace-view-resolver.ts\`, tab to component from
\`MainWorkspace.js\`, API paths collected statically from the view and its imports (2 levels) and matched to \`src/app/api/**\` route files; row counts are
read-only counts for the company \`${COMPANY_SLUG}\` on the table inferred from the route's server module. Family views (for example Payroll) are analysed
as a whole, so APIs are per view file, not per sub-screen. Not verified here: on-screen render and per-role RBAC.

## Summary

${summary.map((s) => `- ${s}`).join("\n")}

## Menu pages by status

${pageStatus.map((p) => `- ${p.id} (${p.label}): ${p.status}`).join("\n")}

## Rows whose view calls no API (${noApiU.length})

${noApiU.map((s) => `- ${s}`).join("\n") || "- none"}

## API paths referenced but missing a route (${missU.length})

${missU.map(([p, ids]) => `- \`${p}\` used by ${[...new Set(ids)].slice(0, 6).join(", ")}`).join("\n") || "- none"}
`;
  writeFileSync(DOC, doc);
  if (pool) await pool.end();
}

main().catch((e: unknown) => { console.error(e instanceof Error ? e.stack : e); process.exit(1); });
