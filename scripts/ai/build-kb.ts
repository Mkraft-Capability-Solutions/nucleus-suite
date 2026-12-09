/**
 * Generates src/lib/ai/kb/nucleus_kb.json from code catalogs (menu, navigation catalog, API route files, workflow
 * operations, entitlement and cockpit catalogs, workflow definitions, picklists, policy corpus). Deterministic: the
 * same catalogs give a byte-identical file. Logic lives in src/lib/ai/kb/build.ts.
 *
 *   npx tsx scripts/ai/build-kb.ts            # write the file
 *   npx tsx scripts/ai/build-kb.ts --check    # exit 1 when the committed file is stale
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildKnowledgeBase, collectRouteFiles, serialiseKnowledgeBase } from "../../src/lib/ai/kb/build";

const root = process.cwd();
const target = path.join(root, "src/lib/ai/kb/nucleus_kb.json");

function main() {
  const kb = buildKnowledgeBase(collectRouteFiles(root));
  const text = serialiseKnowledgeBase(kb);
  const current = existsSync(target) ? readFileSync(target, "utf8") : "";
  if (process.argv.includes("--check")) {
    if (current !== text) {
      console.error("nucleus_kb.json is stale. Run: npx tsx scripts/ai/build-kb.ts");
      process.exitCode = 1;
    }
    return;
  }
  if (current !== text) writeFileSync(target, text);
  console.info(`nucleus_kb.json ${current === text ? "unchanged" : "written"}: ${JSON.stringify(kb.counts)} hash ${kb.contentHash.slice(0, 12)}`);
}

main();
