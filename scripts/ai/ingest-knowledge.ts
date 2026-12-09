/**
 * Builds and syncs the Nucleus Assistant knowledge base (assistant_knowledge, migration 0043). Thin CLI over
 * src/server/ai/nucleus/knowledge-sync.ts, which holds the chunk generation and sync logic.
 *
 *   npx tsx scripts/ai/ingest-knowledge.ts                      # report what would change (all scopes)
 *   npx tsx scripts/ai/ingest-knowledge.ts --apply              # write
 *   flags: --scope platform|tenant|all|runtime   --tenant <uuid>
 */
import { config } from "dotenv";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
import { type SyncScope, syncKnowledge } from "../../src/server/ai/nucleus/knowledge-sync";

const argValue = (name: string): string | undefined => { const i = process.argv.indexOf(`--${name}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const scope = (argValue("scope") ?? "all") as SyncScope;
const apply = process.argv.includes("--apply");

async function main() {
  if (!["platform", "tenant", "all", "runtime"].includes(scope)) throw new Error("--scope must be platform, tenant, all or runtime.");
  const result = await syncKnowledge({ scope, tenantId: argValue("tenant") ?? null, apply });
  console.info(`Knowledge: ${result.chunks} chunks ${JSON.stringify(result.byType)}; ${result.changed} new or changed; ${result.stale} stale; vector column: ${result.vectorColumn}; keyword-only: ${result.keywordOnly}`);
  if (!apply) { console.info("Report only. Pass --apply to write."); return; }
  console.info(`Done: ${result.upserted} upserted (${result.embedded} embedded, ${result.withoutEmbedding} without embedding, re-embedded on the next run), ${result.removed} removed.`);
}

main().catch((error: unknown) => { console.error("Knowledge ingestion failed:", (error as Error).message); process.exitCode = 1; });
