import { describe, expect, it, vi } from "vitest";
import { type Chunk, type Queryable, type SyncDb, EMBED_MAX_ATTEMPTS, chunkHash, embedBatchWithRetry, syncKnowledge } from "./knowledge-sync";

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
    expect(first.upserted).toBe(3);
    expect(second.changed).toBe(0);
    expect(second.upserted).toBe(0);
  });

  it("tenant scope only writes that tenant's chunks and never touches platform or other tenants", async () => {
    const f = fakeDb({ stored: [{ tenant: "", source_key: "nav:gone", content_hash: "x", embedded: true }, { tenant: TENANT_B, source_key: "policy:old", content_hash: "x", embedded: true }] });
    const result = await syncKnowledge({ scope: "tenant", tenantId: TENANT_A }, { db: f.db, embed, log, platformChunks: () => { throw new Error("must not load platform chunks"); } });
    expect(result.upserted).toBe(1);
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
