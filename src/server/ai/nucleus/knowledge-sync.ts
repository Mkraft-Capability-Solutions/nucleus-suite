/**
 * Nucleus Assistant knowledge-base sync (assistant_knowledge, migration 0043). Shared by the CLI
 * (scripts/ai/ingest-knowledge.ts), the `knowledge.sync` scheduled task and first-time setup.
 *
 * Idempotent per (tenant, source_key) + content_hash; rows whose source disappeared are removed; only changed
 * rows are embedded (Gemini, 768 dims). Without a key, or when embedding keeps failing, rows are stored for
 * keyword search and a later run re-embeds them. No "server-only" import so tsx scripts can load it; it holds no
 * client-reachable secrets and is imported only from server code.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { controlPlaneConnectionString } from "@/lib/db/control-plane";
import { NUCLEUS_ACTIONS } from "../../../lib/ai/nucleus-catalog";
import { ANALYSIS_DECLARATIONS, type FunctionDeclaration } from "../../../lib/ai/nucleus-tools";
import { MODULE_CATALOG } from "../../../lib/entitlements/catalog";
import { DIMENSION_LABEL, REPORT_CATALOG, REPORT_FILTERS, REPORT_SUBJECTS } from "../../../lib/ai/report-catalog";

export const EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBED_BATCH = 50;
export const EMBED_CONCURRENCY = 2;
export const EMBED_MAX_ATTEMPTS = 4;
export const EMBED_BACKOFF_MS = 500;
const EMBED_DIMS = 768;
const NIL_TENANT = "00000000-0000-0000-0000-000000000000";

export type DocType = "UI_SCREEN" | "ACTION_SCHEMA" | "COMPANY_POLICY" | "FEATURE_GUIDE";
export type Chunk = { tenantId: string | null; docType: DocType; module: string; roles: string[]; routePath: string | null; title: string; content: string; payload: Record<string, unknown>; sourceKey: string };
/**
 * `runtime` is what the deployed worker refreshes: the tenant's own chunks plus the platform chunks built from code
 * alone (assistant tools, the report catalogue and the feature map). Platform chunks read from repository files (navigation,
 * registers, guides) are left to the CLI and setup, which run where those files exist.
 */
export type SyncScope = "platform" | "tenant" | "all" | "runtime";
const CODE_SOURCE = /^(tool|report|feature):/;
export const codeChunks = (): Chunk[] => [...toolChunks(), ...reportChunks(), ...featureChunks()];
export type SyncOptions = { tenantId?: string | null; scope: SyncScope; apply?: boolean };
export type SyncResult = { chunks: number; byType: Record<string, number>; changed: number; stale: number; upserted: number; removed: number; embedded: number; withoutEmbedding: number; keywordOnly: boolean; vectorColumn: boolean };

export type Queryable = { query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: R[]; rowCount: number | null }> };
export type SyncDb = { run<T>(tenantId: string | null, work: (q: Queryable) => Promise<T>): Promise<T>; close(): Promise<void> };
export type Embedder = (texts: string[]) => Promise<Array<number[] | null>>;
export type SyncDeps = { db?: SyncDb; embed?: Embedder; platformChunks?: () => Chunk[]; codeChunks?: () => Chunk[]; log?: (event: Record<string, unknown>) => void };

const redact = (text: string) => text.replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>").replace(/(key=|bearer\s+)[^\s&"]+/gi, "$1<redacted>");
export function logEvent(event: Record<string, unknown>): void {
  console.info(JSON.stringify({ ts: new Date().toISOString(), component: "knowledge-sync", ...event }));
}
export function errorText(error: unknown): string {
  return redact(error instanceof Error ? error.message : String(error)).slice(0, 300);
}

const ALL = ["*"];
const ADMIN = ["owner", "hr-admin", "hr-manager"];
const PAYROLL = ["owner", "hr-admin", "hr-manager", "payroll-admin", "finance-approver", "auditor"];
/** Screens and forms are described to every member (the screens enforce access); business-rule guides follow the module. */
const rolesForModule = (_module: string): string[] => ALL;
const rolesForGuide = (module: string): string[] => (/payroll|loan|statutory|accounting|finance|compensation|compliance/.test(module) ? PAYROLL : ALL);
const rolesForConfig = (module: string): string[] => (/payroll|loan|compensation|accounting/.test(module) ? PAYROLL : [...ADMIN, "manager", "*"]);

export function navigationChunks(): Chunk[] {
  const nav = JSON.parse(readFileSync("src/config/ui/navigation.catalog.json", "utf8")) as { domains: Array<{ id: string; label: string; groups?: Array<{ heading?: string; items?: Array<{ id: string; label: string; desc?: string; targetTab?: string; tag?: string }> }> }> };
  const chunks: Chunk[] = [];
  for (const domain of nav.domains) {
    for (const group of domain.groups ?? []) {
      for (const item of group.items ?? []) {
        const content = [
          `Screen: ${item.label} (menu: ${domain.label}${group.heading ? ` › ${group.heading}` : ""}).`,
          item.desc ? `What it does: ${item.desc}` : "",
          item.tag ? `Audience: ${item.tag}.` : "",
          `To open it, use the left menu ${domain.label}${group.heading ? ` › ${group.heading}` : ""} › ${item.label}, or ask the assistant to open "${item.label}".`,
        ].filter(Boolean).join("\n");
        chunks.push({ tenantId: null, docType: "UI_SCREEN", module: domain.id, roles: rolesForModule(`${domain.id} ${item.id}`), routePath: item.id, title: item.label, content, payload: { screenId: item.id, tab: item.targetTab ?? null, domain: domain.id, group: group.heading ?? null }, sourceKey: `nav:${item.id}` });
      }
    }
  }
  return chunks;
}

export function registerChunks(): Chunk[] {
  const registry = JSON.parse(readFileSync("src/config/ui/lib.operational-module-registry.json", "utf8")) as { modules: Array<{ id: string; screenId?: string; title: string; description?: string; primary?: string; fields?: unknown[]; states?: string[]; actions?: string[]; columns?: unknown[]; formId?: string }> };
  return registry.modules.flatMap((m) => {
    const fields = (m.fields ?? []).map((f) => (typeof f === "string" ? f : (f as { label?: string; name?: string }).label ?? (f as { name?: string }).name ?? "")).filter(Boolean);
    const columns = (m.columns ?? []).map((c) => (typeof c === "string" ? c : (c as { label?: string }).label ?? "")).filter(Boolean);
    const screen: Chunk = {
      tenantId: null, docType: "UI_SCREEN", module: m.primary ?? "operations", roles: rolesForModule(`${m.primary ?? ""} ${m.id}`), routePath: m.id, title: m.title,
      content: [`Register: ${m.title}${m.screenId ? ` (${m.screenId})` : ""}.`, m.description ?? "", columns.length ? `The list shows: ${columns.join(", ")}.` : "", m.states?.length ? `Records move through these states: ${m.states.join(" → ")}.` : "", m.actions?.length ? `Actions on this screen: ${m.actions.join(", ")}.` : ""].filter(Boolean).join("\n"),
      payload: { screenId: m.id, columns, states: m.states ?? [], actions: m.actions ?? [] }, sourceKey: `register:${m.id}`,
    };
    const form: Chunk[] = fields.length ? [{
      tenantId: null, docType: "ACTION_SCHEMA", module: m.primary ?? "operations", roles: rolesForModule(`${m.primary ?? ""} ${m.id}`), routePath: m.id, title: `${m.title} form${m.formId ? ` (${m.formId})` : ""}`,
      content: `The ${m.title} form${m.formId ? ` (${m.formId})` : ""} captures: ${fields.join(", ")}. Open the ${m.title} screen and use its first action to create a record.`,
      payload: { formId: m.formId ?? null, screenId: m.id, fields: m.fields ?? [] }, sourceKey: `form:${m.id}`,
    }] : [];
    return [screen, ...form];
  });
}

export function actionChunks(): Chunk[] {
  return NUCLEUS_ACTIONS.map((action) => ({
    tenantId: null, docType: "ACTION_SCHEMA" as const, module: action.screen, roles: ALL, routePath: action.screen, title: action.summary,
    content: [`Assistant action ${action.name}: ${action.summary}`, `Fields: ${action.requiredFields.map((f) => `${f.label}${f.optional ? " (optional)" : ""}${f.options ? ` — one of ${f.options.join(", ")}` : f.hint ? ` — ${f.hint}` : ""}`).join("; ")}.`, "The assistant prepares a confirmation card; nothing is submitted until the person confirms it."].join("\n"),
    payload: { action: action.name, method: action.method, path: action.path, fields: action.requiredFields }, sourceKey: `action:${action.name}`,
  }));
}

/** Business-rule guides in `kb/guides` (tracked; see kb/README.md), as [file name, module]. */
const GUIDE_FILES: ReadonlyArray<readonly [string, string]> = [
  ["leave.md", "leave"], ["attendance.md", "attendance"], ["payroll.md", "payroll"],
  ["approval-workflows.md", "workflows"], ["statutory-compliance.md", "compliance"], ["performance.md", "performance"],
  ["erp-integrations.md", "integrations"], ["people-records.md", "people"], ["organisation.md", "organization"], ["assistant.md", "assistant"],
];

export function guideChunks(): Chunk[] {
  const chunks: Chunk[] = [];
  for (const [name, guideModule] of GUIDE_FILES) {
    // The folder is spelled out in each call so the server bundle traces only `kb/guides`, not the whole project.
    if (!existsSync(path.join(process.cwd(), "kb", "guides", name))) continue;
    const file = `kb/guides/${name}`;
    const text = readFileSync(path.join(process.cwd(), "kb", "guides", name), "utf8").replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
    const sections = text.split(/^## /m);
    sections.forEach((section, index) => {
      const body = section.replace(/^# .*$/m, "").trim();
      if (body.length < 80) return;
      const heading = index === 0 ? (text.match(/^# (.*)$/m)?.[1] ?? guideModule) : section.split("\n")[0]!.trim();
      for (let start = 0, part = 0; start < body.length; start += 1800, part++) {
        chunks.push({ tenantId: null, docType: "FEATURE_GUIDE", module: guideModule, roles: rolesForGuide(guideModule), routePath: null, title: `${guideModule} — ${heading}${part ? ` (${part + 1})` : ""}`, content: body.slice(start, start + 1800), payload: { source: file }, sourceKey: `guide:${file}#${index}:${part}` });
      }
    });
  }
  return chunks;
}


type ToolProperty = { type?: string; description?: string; enum?: string[] };

/**
 * One guide per assistant read tool, built from the declarations the model is given, so a tool added there is
 * discoverable ("can you…", "how do I get…") after the next sync without a hand-written guide.
 */
export function toolChunks(declarations: readonly FunctionDeclaration[] = ANALYSIS_DECLARATIONS): Chunk[] {
  return declarations.map((tool) => {
    const properties = Object.entries((tool.parameters?.properties ?? {}) as Record<string, ToolProperty>);
    const required = new Set(tool.parameters?.required ?? []);
    const title = tool.name.replace(/_/g, " ");
    return {
      tenantId: null, docType: "FEATURE_GUIDE" as const, module: "assistant", roles: ALL, routePath: null, title: `Assistant can: ${title}`,
      content: [
        `The Nucleus Volt Assistant can run "${title}": ${tool.description}`,
        properties.length ? `It accepts: ${properties.map(([name, property]) => `${name}${required.has(name) ? " (needed)" : ""}${property.enum ? ` — one of ${property.enum.join(", ")}` : property.description ? ` — ${property.description}` : ""}`).join("; ")}.` : "",
        "Ask for it in plain words; the answer respects the asker's own permissions and company scope.",
      ].filter(Boolean).join("\n").slice(0, 7000),
      payload: { tool: tool.name, parameters: properties.map(([name]) => name), required: [...required] }, sourceKey: `tool:${tool.name}`,
    };
  });
}

/** The report builder's catalogue: one guide per subject (figures, slices, filters, source) and one overview. */
export function reportChunks(): Chunk[] {
  const subjects = REPORT_SUBJECTS.map((subject): Chunk => {
    const entry = REPORT_CATALOG[subject];
    const filters = REPORT_FILTERS.filter((filter) => entry.dimensions.includes(filter)).map((filter) => DIMENSION_LABEL[filter].toLowerCase());
    return {
      tenantId: null, docType: "FEATURE_GUIDE", module: "analytics", roles: ALL, routePath: "analytics_custom", title: `Report subject: ${entry.title}`,
      content: [
        `${entry.title} report. ${entry.about}`,
        `Figures (columns) it can show: ${entry.measures.map((measure) => measure.label).join(", ")}.`,
        `It can be sliced by one or two of: ${entry.dimensions.map((dimension) => DIMENSION_LABEL[dimension].toLowerCase()).join(", ")}.`,
        `It can be limited to one company (or a parent company with its child companies)${filters.length ? `, and filtered by ${filters.join(", ")}` : ""}, over any period up to 36 months, with the change against the period before.`,
        `Source: ${entry.origin}. Ask the assistant for it in plain words; the table exports as CSV, Excel or PDF.`,
      ].join("\n"),
      payload: { subject, measures: entry.measures, dimensions: entry.dimensions, filters }, sourceKey: `report:${subject}`,
    };
  });
  const overview: Chunk = {
    tenantId: null, docType: "FEATURE_GUIDE", module: "analytics", roles: ALL, routePath: "analytics_custom", title: "Building any report with the assistant",
    content: [
      "The assistant builds reports on request and is not limited to the standard report list. Say what you want to see, for example \"payroll by cost centre for the last quarter\" or \"attendance by department and month for Manufacturing\".",
      `Subjects: ${REPORT_SUBJECTS.map((subject) => REPORT_CATALOG[subject].title).join(", ")}.`,
      "A report has a subject, chosen figures, one or two slices, a period and optional filters. When any of these is unclear the assistant asks, offering the organisation's own companies, departments, cost centres, projects and currencies.",
      "After building, the assistant states what the report includes and what can still be added, and asks whether it holds what you need. Ask it to add or remove a figure, change the slice, the period or a filter and it rebuilds the report.",
      "Every report table has CSV, Excel and PDF export buttons. The Custom reports screen offers the same building blocks as a form.",
    ].join("\n"),
    payload: { subjects: [...REPORT_SUBJECTS] }, sourceKey: "report:overview",
  };
  return [overview, ...subjects];
}

const TIER_TEXT = { core: "part of every plan", standard: "included for new organisations by default", addon: "an add-on to the plan" } as const;
/** Console codes (S1, S2…) are internal: the knowledge base names consoles by what they are. */
const plainName = (name: string) => name.replace(/^S\d+\s+/, "");

/**
 * The product's feature map, one guide per module: what the module is for, its sub-modules and their features, built
 * from the module catalogue that also drives each organisation's plan. A feature added there is known to the
 * assistant after the next sync.
 */
export function featureChunks(): Chunk[] {
  return MODULE_CATALOG.map((entry): Chunk => {
    const lines = entry.submodules.flatMap((sub) => [
      `- ${plainName(sub.name)}: ${sub.description}${sub.locked ? " Always on." : sub.defaultEnabled ? "" : " Switched on per organisation."}`,
      ...(sub.features ?? []).map((feature) => `  - ${feature.name}: ${feature.description}${feature.defaultEnabled ? "" : " Switched on per organisation."}`),
    ]);
    return {
      tenantId: null, docType: "FEATURE_GUIDE", module: entry.key, roles: ALL, routePath: null, title: `Module: ${entry.name}`,
      content: [`${entry.name} module of Nucleus Suite (${TIER_TEXT[entry.tier]}). ${entry.description.replace(/\s*S\d+[–-]S\d+/g, "")}`, lines.length ? "It contains:" : "", ...lines].filter(Boolean).join("\n").slice(0, 7000),
      payload: { module: entry.key, tier: entry.tier, submodules: entry.submodules.map((sub) => ({ key: `${entry.key}.${sub.key}`, name: plainName(sub.name), features: (sub.features ?? []).map((feature) => feature.key) })) },
      sourceKey: `feature:${entry.key}`,
    };
  });
}

const MAX_STRUCTURE_NAMES = 60;

/**
 * The organisation's own structure (companies and parents, departments, locations, cost centres, projects, pay
 * currencies, custom employee fields): names only, no personal data, so the assistant knows the values a report
 * can be sliced or filtered by and can ask with real choices.
 */
export async function structureChunks(q: Queryable, tenant: { id: string; name: string }): Promise<Chunk[]> {
  const names = async (sql: string): Promise<string[]> => (await q.query<{ name: string | null }>(sql, [tenant.id])).rows.map((row) => (row.name ?? "").trim()).filter(Boolean).slice(0, MAX_STRUCTURE_NAMES);
  const master = (table: string) => `select distinct coalesce(nullif(attributes->>'name', ''), attributes->>'title') as name from ${table} where tenant_id = $1 and coalesce(record_status, 'active') = 'active' order by 1`;
  // One statement at a time: the sync runs on a single connection inside one transaction.
  const companies = await names(`select le.legal_name || coalesce(' (part of ' || pe.legal_name || ')', '') as name from legal_entities le left join legal_entities pe on pe.tenant_id = le.tenant_id and pe.id = le.parent_legal_entity_id where le.tenant_id = $1 order by (pe.id is not null), le.legal_name`);
  const departments = await names(master("departments"));
  const locations = await names(master("locations"));
  const costCentres = await names(master("cost_centers"));
  const projects = await names(`select distinct nullif(trim(metadata->'project'->>'name'), '') as name from employees where tenant_id = $1 order by 1`);
  const currencies = await names(`select distinct coalesce(nullif(trim(payroll_currency), ''), nullif(trim(currency), '')) as name from employees where tenant_id = $1 order by 1`);
  const lines = [
    companies.length ? `Companies: ${companies.join("; ")}.` : "", departments.length ? `Departments: ${departments.join(", ")}.` : "",
    locations.length ? `Locations: ${locations.join(", ")}.` : "", costCentres.length ? `Cost centres: ${costCentres.join(", ")}.` : "",
    projects.length ? `Projects: ${projects.join(", ")}.` : "", currencies.length ? `Pay currencies: ${currencies.join(", ")}.` : "",
  ].filter(Boolean);
  const chunks: Chunk[] = [];
  if (lines.length) {
    chunks.push({
      tenantId: tenant.id, docType: "COMPANY_POLICY", module: "organization", roles: ALL, routePath: "legal_entity", title: `${tenant.name} — organisation structure`,
      content: [`Organisation structure of ${tenant.name} (reports can be sliced or filtered by any of these):`, ...lines].join("\n").slice(0, 7000),
      payload: { companies, departments, locations, costCentres, projects, currencies }, sourceKey: "org:structure",
    });
  }
  const fields = (await q.query<{ label: string; field_type: string | null; module: string }>(`select label, field_type, module from custom_field_definitions where tenant_id = $1 and coalesce(record_status, 'active') = 'active' order by module, sort_order, label`, [tenant.id])).rows;
  if (fields.length) {
    chunks.push({
      tenantId: tenant.id, docType: "COMPANY_POLICY", module: "people", roles: ALL, routePath: "person_record", title: `${tenant.name} — custom fields`,
      content: [`Custom fields ${tenant.name} keeps on the employee record and other records, in addition to the standard fields:`, ...fields.slice(0, MAX_STRUCTURE_NAMES).map((field) => `- ${field.label}${field.field_type ? ` (${field.field_type.toLowerCase()})` : ""}`)].join("\n"),
      payload: { fields: fields.slice(0, MAX_STRUCTURE_NAMES) }, sourceKey: "org:custom-fields",
    });
  }
  return chunks;
}

export async function policyChunks(q: Queryable, tenantId: string | null): Promise<Chunk[]> {
  const chunks: Chunk[] = [];
  const tenants = (await q.query<{ id: string; name: string }>(`select id::text as id, name from tenants where status = 'active' and ($1::uuid is null or id = $1::uuid)`, [tenantId])).rows;
  for (const tenant of tenants) {
    chunks.push(...await structureChunks(q, tenant));
    const leaveTypes = (await q.query<{ attributes: Record<string, unknown> }>(`select attributes from leave_types where tenant_id = $1 and coalesce(record_status, 'active') = 'active'`, [tenant.id])).rows;
    if (leaveTypes.length) {
      chunks.push({
        tenantId: tenant.id, docType: "COMPANY_POLICY", module: "leave", roles: ALL, routePath: "leave_policy_admin", title: `${tenant.name} — leave types`,
        content: [`Leave types offered by ${tenant.name}:`, ...leaveTypes.map(({ attributes: a }) => `- ${a.name ?? a.Name ?? a.code}${a.code ? ` (${a.code})` : ""}${a.annualEntitlement ? `: ${a.annualEntitlement} days a year` : ""}${a.Accrual ? `; accrual ${a.Accrual}` : ""}${a.carryForward ?? a["Carry forward"] ? `; carry forward ${a.carryForward ?? a["Carry forward"]}` : ""}${a["Expiry rule"] ? `; expiry ${a["Expiry rule"]}` : ""}`)].join("\n"),
        payload: { leaveTypes: leaveTypes.map((r) => r.attributes) }, sourceKey: "policy:leave-types",
      });
    }
    const features = (await q.query<{ feature_key: string; enabled: boolean; config: Record<string, unknown> | null }>(`select feature_key, enabled, config from tenant_features where tenant_id = $1 and config is not null and config <> '{}'::jsonb`, [tenant.id])).rows;
    for (const feature of features) {
      const settings = Object.entries(feature.config ?? {}).map(([key, value]) => `- ${key.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase()}: ${Array.isArray(value) ? value.join(", ") : typeof value === "object" ? JSON.stringify(value) : String(value)}`);
      if (!settings.length) continue;
      const featureModule = feature.feature_key.split(".")[0] ?? "settings";
      chunks.push({
        tenantId: tenant.id, docType: "COMPANY_POLICY", module: featureModule, roles: rolesForConfig(featureModule), routePath: null, title: `${tenant.name} — ${feature.feature_key} settings`,
        content: [`${tenant.name} settings for ${feature.feature_key} (${feature.enabled ? "on" : "off"}):`, ...settings].join("\n").slice(0, 3000),
        payload: { featureKey: feature.feature_key, enabled: feature.enabled, config: feature.config }, sourceKey: `policy:feature:${feature.feature_key}`,
      });
    }
  }
  return chunks;
}

export const platformChunks = (): Chunk[] => [...navigationChunks(), ...registerChunks(), ...actionChunks(), ...toolChunks(), ...reportChunks(), ...featureChunks(), ...guideChunks()];
export const chunkHash = (c: Chunk): string => createHash("sha256").update(JSON.stringify([c.title, c.content, c.roles, c.routePath, c.payload])).digest("hex");

function embeddingKey(): string | undefined {
  return process.env.GOOGLE_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim() || undefined;
}

const defaultSleep = (ms: number) => new Promise<void>((resolveSleep) => setTimeout(resolveSleep, ms));

/** One batch with retry on 429/5xx/network errors (exponential backoff, honours Retry-After); null vectors on persistent failure. */
export async function embedBatchWithRetry(texts: string[], key: string, opts: { fetchImpl?: typeof fetch; sleep?: (ms: number) => Promise<void> } = {}): Promise<Array<number[] | null>> {
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? defaultSleep;
  for (let attempt = 1; attempt <= EMBED_MAX_ATTEMPTS; attempt++) {
    let status = 0;
    let retryAfterMs = 0;
    try {
      const response = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:batchEmbedContents`, {
        method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({ requests: texts.map((text) => ({ model: `models/${EMBEDDING_MODEL}`, content: { parts: [{ text }] }, taskType: "RETRIEVAL_DOCUMENT", outputDimensionality: EMBED_DIMS })) }),
      });
      status = response.status;
      if (response.ok) {
        const payload = (await response.json()) as { embeddings?: Array<{ values?: number[] }> };
        return texts.map((_, i) => (payload.embeddings?.[i]?.values?.length === EMBED_DIMS ? payload.embeddings[i]!.values! : null));
      }
      retryAfterMs = Number(response.headers?.get?.("retry-after") ?? 0) * 1000;
    } catch {
      status = 0;
    }
    const retryable = status === 0 || status === 429 || status >= 500;
    if (!retryable || attempt === EMBED_MAX_ATTEMPTS) break;
    await sleep(Math.max(retryAfterMs, EMBED_BACKOFF_MS * 2 ** (attempt - 1)));
  }
  return texts.map(() => null);
}

export const defaultEmbedder: Embedder = async (texts) => {
  const key = embeddingKey();
  return key ? embedBatchWithRetry(texts, key) : texts.map(() => null);
};

export function createPgDb(connectionString: string): SyncDb {
  const pool = new Pool({ connectionString, max: 2 });
  return {
    async run(tenantId, work) {
      const client = await pool.connect();
      try {
        await client.query("begin");
        await client.query("select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)", [tenantId ?? NIL_TENANT]);
        const value = await work(client as unknown as Queryable);
        await client.query("commit");
        return value;
      } catch (error) {
        await client.query("rollback").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

function defaultDb(): SyncDb {
  const url = controlPlaneConnectionString();
  if (!url) throw new Error("Database is not configured (PLATFORM_DATABASE_URL or DATABASE_URL).");
  return createPgDb(url);
}

/** Runs async work over items with a fixed concurrency. */
async function pooled<T>(items: T[], limit: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const index = next++; await work(items[index]!, index); }
  }));
}

export async function syncKnowledge(options: SyncOptions, deps: SyncDeps = {}): Promise<SyncResult> {
  const apply = options.apply ?? true;
  const log = deps.log ?? logEvent;
  const embed = deps.embed ?? defaultEmbedder;
  const keyed = deps.embed ? true : Boolean(embeddingKey());
  const db = deps.db ?? defaultDb();
  const ownDb = !deps.db;
  const tenantId = options.tenantId ?? null;
  const runtime = options.scope === "runtime";
  const withPlatform = options.scope !== "tenant";
  const withTenants = options.scope !== "platform";
  try {
    const meta = await db.run(null, async (q) => ({
      table: (await q.query<{ t: string | null }>(`select to_regclass('public.assistant_knowledge')::text as t`)).rows[0]?.t,
      vector: Boolean((await q.query(`select 1 from information_schema.columns where table_name = 'assistant_knowledge' and column_name = 'embedding'`)).rowCount),
    }));
    if (!meta.table) throw new Error("assistant_knowledge does not exist: apply migration 0043 first.");
    const hasVector = meta.vector;

    const chunks: Chunk[] = [];
    if (withPlatform) chunks.push(...(runtime ? (deps.codeChunks ?? codeChunks)() : (deps.platformChunks ?? platformChunks)()));
    let tenantIds: string[] = tenantId ? [tenantId] : [];
    if (withTenants) {
      const ids = (await db.run(tenantId, async (q) => (await q.query<{ id: string }>(`select id::text as id from tenants where status = 'active' and ($1::uuid is null or id = $1::uuid)`, [tenantId])).rows)).map((t) => t.id);
      for (const id of ids) chunks.push(...await db.run(id, (tq) => policyChunks(tq, id)));
      tenantIds = ids;
    }
    const existingRows = await db.run(tenantId, async (q) => (await q.query<{ tenant: string; source_key: string; content_hash: string; embedded: boolean }>(
      `select coalesce(tenant_id::text, '') as tenant, source_key, content_hash, ${hasVector ? "embedding is not null" : "false"} as embedded from assistant_knowledge`)).rows);
    const inScope = (tenant: string): boolean => (tenant === "" ? withPlatform : withTenants && (tenantId ? tenant === tenantId : true));
    const existing = new Map(existingRows.filter((r) => inScope(r.tenant) && (r.tenant !== "" || !runtime || CODE_SOURCE.test(r.source_key))).map((r) => [`${r.tenant}|${r.source_key}`, r]));
    const wantVector = hasVector && keyed;
    const changed = chunks.filter((c) => { const row = existing.get(`${c.tenantId ?? ""}|${c.sourceKey}`); return !row || row.content_hash !== chunkHash(c) || (wantVector && !row.embedded); });
    const keep = new Set(chunks.map((c) => `${c.tenantId ?? ""}|${c.sourceKey}`));
    const stale = [...existing.keys()].filter((k) => !keep.has(k));
    const byType = chunks.reduce<Record<string, number>>((acc, c) => ({ ...acc, [c.docType]: (acc[c.docType] ?? 0) + 1 }), {});
    const result: SyncResult = { chunks: chunks.length, byType, changed: changed.length, stale: stale.length, upserted: 0, removed: 0, embedded: 0, withoutEmbedding: 0, keywordOnly: !wantVector, vectorColumn: hasVector };
    if (!apply) return result;

    const batches: Chunk[][] = [];
    for (let i = 0; i < changed.length; i += EMBED_BATCH) batches.push(changed.slice(i, i + EMBED_BATCH));
    await pooled(batches, EMBED_CONCURRENCY, async (batch) => {
      let vectors: Array<number[] | null> = batch.map(() => null);
      if (wantVector) {
        try { vectors = await embed(batch.map((c) => `${c.title}\n${c.content}`)); } catch (error) { log({ level: "warn", event: "embed_failed", error: errorText(error) }); }
      }
      for (const [j, c] of batch.entries()) {
        const vector = vectors[j] ?? null;
        await db.run(c.tenantId, (q) => q.query(
          `insert into assistant_knowledge (tenant_id, doc_type, module, allowed_roles, route_path, title, content, structured_payload, source_key, content_hash${hasVector ? ", embedding, embedding_model" : ""})
           values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10${hasVector ? ", $11::vector, $12" : ""})
           on conflict (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), source_key) do update set
             doc_type = excluded.doc_type, module = excluded.module, allowed_roles = excluded.allowed_roles, route_path = excluded.route_path,
             title = excluded.title, content = excluded.content, structured_payload = excluded.structured_payload, content_hash = excluded.content_hash,
             ${hasVector ? "embedding = excluded.embedding, embedding_model = excluded.embedding_model," : ""} updated_at = now()`,
          [c.tenantId, c.docType, c.module, c.roles, c.routePath, c.title, c.content, JSON.stringify(c.payload), c.sourceKey, chunkHash(c), ...(hasVector ? [vector ? `[${vector.join(",")}]` : null, vector ? EMBEDDING_MODEL : null] : [])],
        ));
        result.upserted += 1;
        if (vector) result.embedded += 1; else if (wantVector) result.withoutEmbedding += 1;
      }
    });
    for (const key of stale) {
      const [tenant, sourceKey] = key.split("|") as [string, string];
      await db.run(tenant || null, (q) => q.query(`delete from assistant_knowledge where coalesce(tenant_id::text, '') = $1 and source_key = $2`, [tenant, sourceKey]));
      result.removed += 1;
    }
    log({ level: "info", event: "synced", scope: options.scope, tenants: tenantIds.length, tenantId, ...result });
    return result;
  } finally {
    if (ownDb) await db.close();
  }
}
