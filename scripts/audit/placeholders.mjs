/**
 * Placeholder audit: fails when rendered-text sources gain a literal dash placeholder (en dash, em dash or hyphen
 * in quotes) used as a data fallback. Use <NotAvailable /> (src/components/Common/NotAvailable.tsx) instead, or return
 * null from the API and let the view show the localised "Not available".
 *
 *   npm run audit:placeholders            check against scripts/audit/placeholder-baseline.json
 *   npm run audit:placeholders -- --update   rewrite the baseline (only ever to LOWER counts)
 */
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const baselineFile = path.join(root, "scripts/audit/placeholder-baseline.json");
const ROOTS = ["src/components", "src/modules", "src/app"];
const EXT = /\.(tsx|js|jsx)$/;
const SKIP = /\.(test|spec)\.|\.d\.ts$/;
const PLACEHOLDER = /(\?\?|\|\|)\s*["'`][–—-]["'`]|[>(]\s*["'][–—]["']\s*[)<]|\?\s*["'][–—]["']\s*:|:\s*["'][–—]["']\s*[,;)}]/g;

function walk(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXT.test(entry.name) && !SKIP.test(entry.name)) out.push(full);
  }
}

export function scan() {
  const files = [];
  for (const r of ROOTS) if (fs.existsSync(path.join(root, r))) walk(path.join(root, r), files);
  const counts = {};
  for (const file of files) {
    const hits = fs.readFileSync(file, "utf8").match(PLACEHOLDER);
    if (hits) counts[path.relative(root, file)] = hits.length;
  }
  return counts;
}

const counts = scan();
const total = Object.values(counts).reduce((a, b) => a + b, 0);
if (process.argv.includes("--update")) {
  fs.writeFileSync(baselineFile, `${JSON.stringify(counts, null, 2)}\n`);
  console.info(`baseline written: ${total} placeholders in ${Object.keys(counts).length} files`);
} else {
  const baseline = fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, "utf8")) : {};
  const failures = Object.entries(counts).filter(([file, n]) => n > (baseline[file] ?? 0));
  for (const [file, n] of failures) console.error(`NEW placeholder(s): ${file} has ${n}, baseline ${baseline[file] ?? 0}`);
  console.info(`placeholders: ${total} in ${Object.keys(counts).length} files (baseline ${Object.values(baseline).reduce((a, b) => a + b, 0)})`);
  if (failures.length) process.exit(1);
}
