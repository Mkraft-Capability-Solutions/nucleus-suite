import { describe, expect, it, vi } from "vitest";
import { type Chunk, type Queryable, type SyncDb, EMBED_MAX_ATTEMPTS, chunkHash, embedBatchWithRetry, featureChunks, guideChunks, reportChunks, structureChunks, syncKnowledge, toolChunks } from "./knowledge-sync";
import { ANALYSIS_DECLARATIONS } from "../../../lib/ai/nucleus-tools";
import { REPORT_SUBJECTS } from "../../../lib/ai/report-catalog";

const TENANT_A = "11111111-1111-4111-8111-111111111111";
const TENANT_B = "22222222-2222-4222-8222-222222222222";
const vector = Array.from({ length: 768 }, () => 0.1);

type Row = { tenant: string; source_key: string; content_hash: string; embedded: boolean };

function fakeDb(opts: { stored?: Row[]; vector?: boolean } = {}) {
  const stored = new Map((opts.stored ?? []).map((r) => [`${r.tenant}|${r.source_key}`, r]));
  const writes: Array<{ tenant: string | null; key: string; embedded: boolean }> = [];
  const deletes: string[] = [];
  const query = (ctx: string | null): Queryable["query"] => (async (sql: string, params: unknown[] = []) => {
    if (sql.includes("to_regclass")) return { rows: [{ t: "assistant_knowledge" }], rowCount: 1 };
    if (sql.includes("information_schema.columns")) return { rows: opts.vector === false ? [] : [{}], rowCount: opts.vector === false ? 0 : 1 };
    if (sql.includes("from tenants where status")) return { rows: [{ id: TENANT_A, name: "Alpha" }, { id: TENANT_B, name: "Beta" }].filter((t) => !params[0] || t.id === params[0]), rowCount: 1 };
    if (sql.includes("from leave_types")) return { rows: [{ attributes: { name: `Leave of ${String(params[0])}`, code: "EL" } }], rowCount: 1 };
    if (sql.includes("from tenant_features")) return { rows: [], rowCount: 0 };
    if (sql.includes("from legal_entities le")) return { rows: [{ name: "Alpha Holdings" }, { name: "Alpha Retail (part of Alpha Holdings)" }], rowCount: 2 };
    if (sql.includes("from custom_field_definitions")) return { rows: [{ label: "Blood group", field_type: "TEXT", module: "EMPLOYEE_MASTER" }], rowCount: 1 };
    if (/from (departments|locations|cost_centers|employees) /.test(sql)) return { rows: sql.includes("from departments") ? [{ name: "Finance" }] : [], rowCount: 0 };
    if (sql.startsWith("select") && sql.includes("from assistant_knowledge")) return { rows: [...stored.values()], rowCount: stored.size };
    if (sql.startsWith("insert into assistant_knowledge")) {
      const [tenant, , , , , , , , key, hash] = params as [string | null, ...unknown[]];
      const k = `${tenant ?? ""}|${String(params[8])}`;
      const embedded = opts.vector !== false && params[10] != null;
      stored.set(k, { tenant: tenant ?? "", source_key: String(params[8]), content_hash: String(hash), embedded });
      writes.push({ tenant: ctx, key: String(key ?? params[8]), embedded });
      return { rows: [], rowCount: 1 };
    }
    if (sql.startsWith("delete from assistant_knowledge")) { deletes.push(`${String(params[0])}|${String(params[1])}`); stored.delete(`${String(params[0])}|${String(params[1])}`); return { rows: [], rowCount: 1 }; }
    throw new Error(`unexpected sql: ${sql.slice(0, 40)}`);
  }) as Queryable["query"];
  const db: SyncDb = { run: (tenant, work) => work({ query: query(tenant) }), close: async () => undefined };
  return { db, stored, writes, deletes };
}

const platformChunk = (key: string, content: string): Chunk => ({ tenantId: null, docType: "UI_SCREEN", module: "m", roles: ["*"], routePath: null, title: key, content, payload: {}, sourceKey: key });
const log = () => undefined;
const embed = async (texts: string[]) => texts.map(() => vector);

describe("syncKnowledge", () => {
  it("is idempotent: a second run writes nothing", async () => {
    const f = fakeDb();
    const deps = { db: f.db, embed, log, platformChunks: () => [platformChunk("nav:a", "one")] };
    const first = await syncKnowledge({ scope: "all" }, deps);
    const second = await syncKnowledge({ scope: "all" }, deps);
    // One platform chunk, and per tenant: leave types, organisation structure and custom fields.
    expect(first.upserted).toBe(7);
    expect(second.changed).toBe(0);
    expect(second.upserted).toBe(0);
  });

  it("tenant scope only writes that tenant's chunks and never touches platform or other tenants", async () => {
    const f = fakeDb({ stored: [{ tenant: "", source_key: "nav:gone", content_hash: "x", embedded: true }, { tenant: TENANT_B, source_key: "policy:old", content_hash: "x", embedded: true }] });
    const result = await syncKnowledge({ scope: "tenant", tenantId: TENANT_A }, { db: f.db, embed, log, platformChunks: () => { throw new Error("must not load platform chunks"); } });
    expect(result.upserted).toBe(3);
    expect(f.writes.every((w) => w.tenant === TENANT_A)).toBe(true);
    expect(f.deletes).toEqual([]);
    expect(f.stored.has("|nav:gone")).toBe(true);
    expect(f.stored.has(`${TENANT_B}|policy:old`)).toBe(true);
  });

  it("removes rows whose source disappeared and embeds only changed rows", async () => {
    const keep = platformChunk("nav:keep", "same");
    const f = fakeDb({ stored: [{ tenant: "", source_key: "nav:keep", content_hash: chunkHash(keep), embedded: true }, { tenant: "", source_key: "nav:old", content_hash: "x", embedded: true }] });
    const embedSpy = vi.fn(embed);
    const result = await syncKnowledge({ scope: "platform" }, { db: f.db, embed: embedSpy, log, platformChunks: () => [keep, platformChunk("nav:new", "fresh")] });
    expect(f.deletes).toEqual(["|nav:old"]);
    expect(result.upserted).toBe(1);
    expect(embedSpy).toHaveBeenCalledTimes(1);
    expect(embedSpy.mock.calls[0]![0]).toHaveLength(1);
  });

  it("falls back to keyword-only when embedding fails and re-embeds on the next run", async () => {
    const f = fakeDb();
    const chunks = () => [platformChunk("nav:a", "one")];
    const failed = await syncKnowledge({ scope: "platform" }, { db: f.db, embed: async (t) => t.map(() => null), log, platformChunks: chunks });
    expect(failed.withoutEmbedding).toBe(1);
    const retried = await syncKnowledge({ scope: "platform" }, { db: f.db, embed, log, platformChunks: chunks });
    expect(retried.changed).toBe(1);
    expect(retried.embedded).toBe(1);
  });

  it("stores keyword-only without a vector column and does not loop on unembedded rows", async () => {
    const f = fakeDb({ vector: false });
    const deps = { db: f.db, embed, log, platformChunks: () => [platformChunk("nav:a", "one")] };
    await syncKnowledge({ scope: "platform" }, deps);
    expect((await syncKnowledge({ scope: "platform" }, deps)).changed).toBe(0);
  });
});

describe("embedBatchWithRetry", () => {
  const ok = () => new Response(JSON.stringify({ embeddings: [{ values: vector }] }), { status: 200 });
  it("retries 429 with backoff then succeeds", async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response("", { status: 429 })).mockResolvedValueOnce(new Response("", { status: 503 })).mockResolvedValueOnce(ok());
    const sleep = vi.fn(async (_ms: number) => undefined);
    const out = await embedBatchWithRetry(["x"], "k", { fetchImpl, sleep });
    expect(out[0]).toHaveLength(768);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([500, 1000]);
  });
  it("returns null vectors after persistent failure and does not retry 4xx", async () => {
    const always = vi.fn<typeof fetch>().mockImplementation(async () => new Response("", { status: 500 }));
    expect(await embedBatchWithRetry(["x"], "k", { fetchImpl: always, sleep: async () => undefined })).toEqual([null]);
    expect(always).toHaveBeenCalledTimes(EMBED_MAX_ATTEMPTS);
    const bad = vi.fn<typeof fetch>().mockImplementation(async () => new Response("", { status: 400 }));
    await embedBatchWithRetry(["x"], "k", { fetchImpl: bad, sleep: async () => undefined });
    expect(bad).toHaveBeenCalledTimes(1);
  });
});

describe("discovered knowledge", () => {
  it("describes_every_assistant_tool_from_its_declaration", () => {
    const chunks = toolChunks();
    expect(chunks.map((c) => c.sourceKey)).toEqual(ANALYSIS_DECLARATIONS.map((tool) => `tool:${tool.name}`));
    const report = chunks.find((c) => c.sourceKey === "tool:custom_report")!;
    expect(report.content).toContain("subject (needed)");
    expect(chunks.every((c) => c.content.length <= 8000 && c.tenantId === null)).toBe(true);
  });

  it("describes_every_report_subject_and_the_builder", () => {
    const chunks = reportChunks();
    expect(chunks.map((c) => c.sourceKey)).toEqual(["report:overview", ...REPORT_SUBJECTS.map((subject) => `report:${subject}`)]);
    expect(chunks.find((c) => c.sourceKey === "report:payroll")!.content).toContain("Gross pay");
    expect(chunks.find((c) => c.sourceKey === "report:recruitment")!.content).not.toContain("cost centre");
  });

  it("describes_every_module_of_the_product_without_internal_console_codes", () => {
    const chunks = featureChunks();
    expect(chunks.length).toBeGreaterThan(10);
    expect(new Set(chunks.map((c) => c.sourceKey)).size).toBe(chunks.length);
    expect(chunks.every((c) => c.content.length >= 1 && c.content.length <= 8000 && !/\bS\d{1,2}\b/.test(c.content))).toBe(true);
    expect(chunks.find((c) => c.sourceKey === "feature:ai")!.content).toContain("AI agents");
  });

  it("reads_the_guides_from_the_tracked_kb_folder", () => {
    const sources = new Set(guideChunks().map((c) => String(c.payload.source)));
    for (const file of ["leave", "attendance", "payroll", "people-records", "organisation", "assistant"]) expect(sources.has(`kb/guides/${file}.md`)).toBe(true);
  });

  it("records_the_organisation_structure_and_custom_fields_per_tenant", async () => {
    const f = fakeDb();
    const chunks = await f.db.run(TENANT_A, (q) => structureChunks(q, { id: TENANT_A, name: "Alpha" }));
    expect(chunks.map((c) => c.sourceKey)).toEqual(["org:structure", "org:custom-fields"]);
    expect(chunks[0]!.content).toContain("Alpha Retail (part of Alpha Holdings)");
    expect(chunks[0]!.content).toContain("Departments: Finance.");
    expect(chunks[1]!.content).toContain("Blood group (text)");
    expect(chunks.every((c) => c.tenantId === TENANT_A)).toBe(true);
  });

  it("runtime_scope_refreshes_code_chunks_and_leaves_file_based_platform_rows", async () => {
    const f = fakeDb({ stored: [{ tenant: "", source_key: "nav:a", content_hash: "h", embedded: true }, { tenant: "", source_key: "tool:retired", content_hash: "h", embedded: true }] });
    const code: Chunk = { tenantId: null, docType: "FEATURE_GUIDE", module: "assistant", roles: ["*"], routePath: null, title: "t", content: "c", payload: {}, sourceKey: "tool:new" };
    const result = await syncKnowledge({ scope: "runtime", tenantId: TENANT_A }, { db: f.db, embed, log, codeChunks: () => [code], platformChunks: () => { throw new Error("must not read repository files"); } });
    expect(f.deletes).toEqual(["|tool:retired"]);
    expect(f.stored.has("|nav:a")).toBe(true);
    expect(f.stored.has("|tool:new")).toBe(true);
    expect(result.removed).toBe(1);
  });
});
