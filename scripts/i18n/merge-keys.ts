/**
 * Validate and merge locale keys into all 11 src/locales/<lang>/interface.json files.
 *
 * Usage (from the repo root):
 *   npx tsx --tsconfig tsconfig.json scripts/i18n/merge-keys.ts <keys.json> [--merge]
 *
 * <keys.json>: { "<namespace>.<leaf>": { "en": "...", "hi": "...", ... "ar": "..." }, ... }
 *   namespace = everything before the last dot, e.g. "components.Workspace.payroll.LoanApplicationModal".
 *   It is created in every locale file when missing.
 *
 * Checks every language: present and non-empty, balanced braces, the same ICU arguments (name and kind) as English,
 * and that it renders with sample values (every plural count and select branch) without leftover braces.
 * --merge writes only when there are 0 problems. A directory lock makes concurrent merges from several agents safe.
 */
import fs from "node:fs";
import path from "node:path";
import { formatMessage } from "@/lib/icu-format";

const [, , keysPath, mode] = process.argv;
if (!keysPath) throw new Error("usage: merge-keys.ts <keys.json> [--merge]");
const all = JSON.parse(fs.readFileSync(keysPath, "utf8")) as Record<string, Record<string, string>>;
const LANGS = ["en", "hi", "mr", "ta", "te", "bn", "es", "fr", "de", "ja", "ar"] as const;
const PLURAL_SAMPLES = [0, 1, 2, 3, 5, 11, 1.5];

type ArgKind = "plain" | "plural" | "selectordinal" | "select" | "other";
type ArgInfo = { kind: ArgKind; selectors: Set<string> };

/** Minimal ICU parser: collects argument names, kinds and select selectors; returns false when the syntax breaks. */
function parse(text: string): { ok: boolean; args: Map<string, ArgInfo> } {
  const args = new Map<string, ArgInfo>();
  let i = 0;
  const ws = () => { while (i < text.length && /\s/.test(text[i]!)) i++; };
  const ident = () => { const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i)); if (!m) return ""; i += m[0].length; return m[0]; };
  const message = (depth: number): boolean => {
    while (i < text.length) {
      const c = text[i]!;
      if (c === "{") { i++; if (!argument()) return false; continue; }
      if (c === "}") return depth > 0;
      i++;
    }
    return depth === 0;
  };
  const argument = (): boolean => {
    ws();
    const name = ident();
    if (!name) return false;
    ws();
    if (text[i] === "}") { i++; if (!args.has(name)) args.set(name, { kind: "plain", selectors: new Set() }); return true; }
    if (text[i] !== ",") return false;
    i++; ws();
    const type = ident();
    ws();
    if (type === "plural" || type === "selectordinal" || type === "select") {
      if (text[i] !== ",") return false;
      i++;
      const info: ArgInfo = args.get(name) ?? { kind: type, selectors: new Set() };
      info.kind = type;
      args.set(name, info);
      for (;;) {
        ws();
        if (text[i] === "}") { i++; return true; }
        const sel = /^(=\d+(\.\d+)?|offset:\s*\d+|[A-Za-z_][A-Za-z0-9_-]*)/.exec(text.slice(i));
        if (!sel) return false;
        i += sel[0].length;
        if (sel[0].startsWith("offset")) continue;
        info.selectors.add(sel[0]);
        ws();
        if (text[i] !== "{") return false;
        i++;
        if (!message(1)) return false;
        if (text[i] !== "}") return false;
        i++;
      }
    }
    // number / date / time / other formatted arguments: skip to the matching brace.
    let depth = 1;
    while (i < text.length && depth > 0) { if (text[i] === "{") depth++; else if (text[i] === "}") depth--; i++; }
    if (depth !== 0) return false;
    if (!args.has(name)) args.set(name, { kind: "other", selectors: new Set() });
    return true;
  };
  const ok = message(0) && i >= text.length;
  return { ok, args };
}

function samples(en: Map<string, ArgInfo>): Array<Record<string, string | number>> {
  const base: Record<string, string | number> = {};
  for (const [name, info] of en) base[name] = info.kind === "plural" || info.kind === "selectordinal" ? 3 : info.kind === "select" ? "other" : "Sample";
  const out: Array<Record<string, string | number>> = [base];
  for (const [name, info] of en) {
    if (info.kind === "plural" || info.kind === "selectordinal") for (const n of PLURAL_SAMPLES) out.push({ ...base, [name]: n });
    if (info.kind === "select") for (const s of info.selectors) out.push({ ...base, [name]: s });
  }
  return out;
}

let problems = 0;
const report = (...parts: unknown[]) => { console.log(...parts); problems++; };
for (const [key, byLang] of Object.entries(all)) {
  if (!key.includes(".")) report("BAD KEY (needs namespace.leaf)", key);
  const en = byLang.en;
  if (typeof en !== "string" || !en.trim()) { report("MISSING en", key); continue; }
  const enParsed = parse(en);
  if (!enParsed.ok) { report("SYNTAX en", key); continue; }
  for (const lang of LANGS) {
    const text = byLang[lang];
    if (typeof text !== "string" || !text.trim()) { report("MISSING", lang, key); continue; }
    const parsed = parse(text);
    if (!parsed.ok) { report("SYNTAX", lang, key, JSON.stringify(text)); continue; }
    const want = [...enParsed.args].map(([n, a]) => `${n}:${a.kind}`).sort().join(",");
    const got = [...parsed.args].map(([n, a]) => `${n}:${a.kind}`).sort().join(",");
    if (want !== got) report("ARGS", lang, key, "want", want, "got", got);
    for (const [name, info] of parsed.args) {
      if ((info.kind === "plural" || info.kind === "selectordinal" || info.kind === "select") && !info.selectors.has("other")) report("NO-OTHER", lang, key, name);
    }
    for (const values of samples(enParsed.args)) {
      const out = formatMessage(text, values, lang);
      if (/[{}]/.test(out)) { report("RENDER", lang, key, JSON.stringify(out)); break; }
    }
  }
}
console.log("keys:", Object.keys(all).length, "problems:", problems);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function withLock(run: () => void): Promise<void> {
  const lock = path.join(path.dirname(path.resolve(process.argv[1]!)), ".locale-lock");
  const started = Date.now();
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch {
      if (Date.now() - started > 120_000) throw new Error(`locale lock busy for 2 minutes: ${lock}`);
      await sleep(250);
    }
  }
  try { run(); } finally { fs.rmdirSync(lock); }
}

async function main(): Promise<void> {
  if (mode !== "--merge") return;
  if (problems > 0) {
    console.log("NOT MERGED: fix the problems above first.");
    process.exitCode = 1;
  } else {
    await withLock(() => {
      for (const lang of LANGS) {
        const file = `src/locales/${lang}/interface.json`;
        const data = JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, Record<string, string>>;
        let changed = 0;
        for (const [fullKey, byLang] of Object.entries(all)) {
          const ns = fullKey.slice(0, fullKey.lastIndexOf("."));
          const leaf = fullKey.slice(fullKey.lastIndexOf(".") + 1);
          if (!data[ns] || typeof data[ns] !== "object") data[ns] = {};
          if (data[ns][leaf] !== byLang[lang]) { data[ns][leaf] = byLang[lang]!; changed++; }
        }
        fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
        console.log(lang, "changed", changed);
      }
    });
  }
}
void main();
