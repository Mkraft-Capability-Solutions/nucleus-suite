import "server-only";

import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";
import { googleApiKey } from "@/server/ai/nucleus/session";
import { OUT_OF_SCOPE_TEXT } from "@/lib/ai/nucleus-tools";
import { describeHit, searchKb, type KbKind } from "@/lib/ai/kb";

/**
 * Nucleus Volt Assistant knowledge retrieval: hybrid search over assistant_knowledge (migration 0043).
 *
 *  - Pre-filter in SQL, always: platform rows (tenant_id IS NULL) or the caller's own tenant, and
 *    allowed_roles overlapping the caller's roles ('*' = everyone). No cross-tenant or cross-role chunk
 *    can be ranked, let alone returned. RLS enforces the tenant rule again underneath.
 *  - Rank twice and fuse with Reciprocal Rank Fusion: cosine similarity on the embedding (HNSW) and
 *    ts_rank on the generated tsvector. Exact terms ("F&F", "E1041") and synonyms both land.
 *  - Degrades instead of failing: no embedding key, no pgvector, or no embedded rows → keyword only.
 */

export const DOC_TYPES = ["UI_SCREEN", "ACTION_SCHEMA", "COMPANY_POLICY", "FEATURE_GUIDE"] as const;
export type DocType = (typeof DOC_TYPES)[number];
export const EMBEDDING_MODEL = "gemini-embedding-001";
export const EMBEDDING_DIMENSIONS = 768;
/** Below this cosine similarity a vector hit is not considered relevant. */
export const SIMILARITY_FLOOR = 0.72;
const RRF_K = 60;

export type KnowledgeHit = {
  title: string; docType: DocType; module: string; routePath: string | null; content: string;
  payload: Record<string, unknown>; similarity: number | null; keywordRank: number | null; score: number;
};

const searchArgs = z.object({ query: z.string().trim().min(2).max(500), docType: z.enum(DOC_TYPES).optional(), limit: z.number().int().min(1).max(8).optional() });

export async function embedText(text: string, taskType: "RETRIEVAL_QUERY" | "RETRIEVAL_DOCUMENT", fetcher: typeof fetch = fetch): Promise<number[] | null> {
  const apiKey = googleApiKey();
  if (!apiKey) return null;
  const response = await fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${EMBEDDING_MODEL}:embedContent`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
    body: JSON.stringify({ model: `models/${EMBEDDING_MODEL}`, content: { parts: [{ text: text.slice(0, 8000) }] }, taskType, outputDimensionality: EMBEDDING_DIMENSIONS }),
  }).catch(() => null);
  if (!response?.ok) return null;
  const payload = (await response.json().catch(() => null)) as { embedding?: { values?: number[] } } | null;
  const values = payload?.embedding?.values;
  return Array.isArray(values) && values.length === EMBEDDING_DIMENSIONS ? values : null;
}

const vectorLiteral = (values: number[]) => `[${values.map((v) => Number(v).toFixed(6)).join(",")}]`;

type Row = { title: string; doc_type: DocType; module: string; route_path: string | null; content: string; structured_payload: Record<string, unknown> | null; similarity: number | null; keyword_rank: number | null; score: number };

/** Hybrid (or keyword-only) retrieval for the caller's tenant and roles. */
export async function searchKnowledge(access: Access, query: string, options: { docType?: DocType; limit?: number; embedding?: number[] | null } = {}): Promise<{ hits: KnowledgeHit[]; mode: "hybrid" | "keyword" | "unavailable" }> {
  const limit = options.limit ?? 5;
  const roles = [...new Set(["*", ...access.context.roles])];
  const docType = options.docType ?? null;
  const embedding = options.embedding === undefined ? await embedText(query, "RETRIEVAL_QUERY") : options.embedding;
  try {
    const [rows] = await tenantTx(access, [
      embedding
        ? sqlClient`
          with scoped as (
            select * from assistant_knowledge k
             where (k.tenant_id is null or k.tenant_id = ${access.tenantId}::uuid)
               and k.allowed_roles && ${roles}::text[]
               and (${docType}::text is null or k.doc_type = ${docType}::text)
          ),
          semantic as (
            select id, 1 - (embedding <=> ${vectorLiteral(embedding)}::vector) as similarity,
                   row_number() over (order by embedding <=> ${vectorLiteral(embedding)}::vector) as r
              from scoped where embedding is not null
             order by embedding <=> ${vectorLiteral(embedding)}::vector limit 20
          ),
          lexical as (
            select id, ts_rank(fts_tokens, websearch_to_tsquery('english', ${query})) as keyword_rank,
                   row_number() over (order by ts_rank(fts_tokens, websearch_to_tsquery('english', ${query})) desc) as r
              from scoped where fts_tokens @@ websearch_to_tsquery('english', ${query})
             order by keyword_rank desc limit 20
          )
          select s.title, s.doc_type, s.module, s.route_path, s.content, s.structured_payload,
                 sem.similarity::float as similarity, lex.keyword_rank::float as keyword_rank,
                 (coalesce(1.0 / (${RRF_K} + sem.r), 0) + coalesce(1.0 / (${RRF_K} + lex.r), 0))::float as score
            from scoped s
            left join semantic sem on sem.id = s.id
            left join lexical lex on lex.id = s.id
           where lex.id is not null or (sem.id is not null and sem.similarity >= ${SIMILARITY_FLOOR})
           order by score desc limit ${limit}`
        : sqlClient`
          select k.title, k.doc_type, k.module, k.route_path, k.content, k.structured_payload,
                 null::float as similarity,
                 ts_rank(k.fts_tokens, websearch_to_tsquery('english', ${query}))::float as keyword_rank,
                 ts_rank(k.fts_tokens, websearch_to_tsquery('english', ${query}))::float as score
            from assistant_knowledge k
           where (k.tenant_id is null or k.tenant_id = ${access.tenantId}::uuid)
             and k.allowed_roles && ${roles}::text[]
             and (${docType}::text is null or k.doc_type = ${docType}::text)
             and k.fts_tokens @@ websearch_to_tsquery('english', ${query})
           order by score desc limit ${limit}`,
    ]);
    const hits = (rows as Row[]).map((row) => ({
      title: row.title, docType: row.doc_type, module: row.module, routePath: row.route_path, content: row.content,
      payload: row.structured_payload ?? {}, similarity: row.similarity, keywordRank: row.keyword_rank, score: row.score,
    }));
    return { hits, mode: embedding ? "hybrid" : "keyword" };
  } catch (error) {
    // 42P01: the knowledge table is not provisioned in this database yet.
    const code = (error as { code?: string }).code;
    if (code === "42P01") return { hits: [], mode: "unavailable" };
    // 42703 / 42704: no pgvector column or type here; fall back to keyword search.
    if (embedding && (code === "42703" || code === "42704" || code === "42883")) return searchKnowledge(access, query, { ...options, embedding: null });
    throw error;
  }
}

/** Which generated-catalog records (src/lib/ai/kb) answer each knowledge bucket; no bucket = all of them. */
const CATALOG_KINDS: Readonly<Record<DocType, readonly KbKind[]>> = {
  UI_SCREEN: ["screen", "report"],
  ACTION_SCHEMA: ["action", "api"],
  FEATURE_GUIDE: ["workflow"],
  COMPANY_POLICY: [],
};
const CATALOG_NOTE = "Catalog entries describe screens, reports, workflows, actions and APIs generated from the application itself; open a screen with navigate_to_page.";

/**
 * The search_knowledge tool: grounded chunks with their source, or an explicit "nothing found", plus matching
 * records from the generated application catalog (screens, reports, workflows, actions, APIs).
 */
export async function searchKnowledgeTool(access: Access, raw: unknown) {
  const input = searchArgs.parse(raw ?? {});
  const kinds = input.docType ? CATALOG_KINDS[input.docType] : undefined;
  const catalog = kinds && kinds.length === 0 ? [] : searchKb(input.query, { kinds, limit: input.limit ?? 5 }).map(describeHit);
  const note = catalog.length ? ` ${CATALOG_NOTE}` : "";
  const { hits, mode } = await searchKnowledge(access, input.query, { docType: input.docType, limit: input.limit });
  if (mode === "unavailable") return { available: false, message: `The Nucleus knowledge base is not provisioned in this environment yet.${note}`, results: [], catalog };
  if (hits.length === 0) return { available: true, message: `No Nucleus Suite knowledge matched. Do not answer from general knowledge; say the platform holds no guidance on this.${note}`, results: [], catalog };
  return {
    available: true,
    mode,
    results: hits.map((hit) => ({ title: hit.title, type: hit.docType, module: hit.module, screen: hit.routePath, content: hit.content, ...(Object.keys(hit.payload).length ? { details: hit.payload } : {}) })),
    catalog,
  };
}

/* -------------------------------------------------------------------------- */
/* Scope guard (runs before the model, costs no tokens)                       */
/* -------------------------------------------------------------------------- */

export const OUT_OF_SCOPE_REPLY = OUT_OF_SCOPE_TEXT;

/** The scope rule lives in one pure module so the browser and the server apply the same lists. */
export { classifyScope } from "@/lib/ai/assistant-intents";
