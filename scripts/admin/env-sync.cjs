#!/usr/bin/env node
/**
 * Re-orders real env files into the structure of .env.example without exposing any value.
 *
 *   npm run env:sync -- --file .env.local           dry run: lists missing / extra / duplicate key NAMES only
 *   npm run env:sync -- --file .env.local --apply   writes (backup: <file>.bak-<timestamp>)
 *   npm run env:sync -- --all [--apply]             every .env* file except .env.example and backups
 *   add --fill-defaults                             fill missing keys with the template's plain defaults (never secrets)
 *
 * Output layout: the template's sections and comments, in order. A key the file defines keeps its own value (the raw
 * text after "=", untouched). A key the file lacks is written commented out ("# KEY=") so the gap is visible. Keys the
 * file has but the template does not are kept, unchanged, in a final section. Duplicate keys: the last occurrence wins
 * (dotenv semantics) and is reported. Values are never printed.
 */
const fs = require("node:fs");
const path = require("node:path");

const TEMPLATE = ".env.example";
const args = process.argv.slice(2);
const apply = args.includes("--apply");
// --fill-defaults: a key the file lacks gets the template's plain default; <placeholder> and empty values stay commented.
const fillDefaults = args.includes("--fill-defaults");
const fileArg = args[args.indexOf("--file") + 1];
const KEY_LINE = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

function parseTemplate(text) {
  // Lines in order: { kind: "text", line } for comments/blank lines, { kind: "key", key } for KEY=placeholder.
  return text.split(/\r?\n/).map((line) => {
    const match = KEY_LINE.exec(line);
    return match ? { kind: "key", key: match[1], sample: match[2].trim() } : { kind: "text", line };
  });
}

function parseTarget(text) {
  const values = new Map();
  const duplicates = new Set();
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue;
    const match = KEY_LINE.exec(line);
    if (!match) continue;
    if (values.has(match[1])) duplicates.add(match[1]);
    values.set(match[1], match[2]);
  }
  return { values, duplicates };
}

function render(templateLines, target, fileName) {
  const known = new Set();
  const filled = [];
  const out = [];
  for (const entry of templateLines) {
    if (entry.kind === "text") {
      out.push(entry.line.replace("environment template (names and safe placeholders only; never put real values in this file)", `environment for ${fileName} (structure synced from ${TEMPLATE})`));
      continue;
    }
    known.add(entry.key);
    if (target.values.has(entry.key)) { out.push(`${entry.key}=${target.values.get(entry.key)}`); continue; }
    const usable = fillDefaults && entry.sample !== "" && !entry.sample.startsWith("<");
    if (usable) filled.push(entry.key);
    out.push(usable ? `${entry.key}=${entry.sample}` : `# ${entry.key}=`);
  }
  const extra = [...target.values.keys()].filter((key) => !known.has(key));
  if (extra.length) {
    while (out.length && out[out.length - 1] === "") out.pop();
    out.push("", "# ---------------------------------------------------------------------------------------------------------------------");
    out.push("# 12. Keys only in this file (not in .env.example): review, then add them to the template or remove them");
    out.push("# ---------------------------------------------------------------------------------------------------------------------");
    for (const key of extra) out.push(`${key}=${target.values.get(key)}`);
  }
  const missing = [...known].filter((key) => !target.values.has(key) && !filled.includes(key));
  return { text: `${out.join("\n").replace(/\n+$/, "")}\n`, extra, missing, filled };
}

function targets() {
  if (fileArg && !fileArg.startsWith("--")) return [fileArg];
  if (!args.includes("--all")) {
    console.error("Pass --file <env file> or --all. Add --apply to write.");
    process.exit(1);
  }
  return fs.readdirSync(".").filter((name) => /^\.env($|\.)/.test(name) && name !== TEMPLATE && !/\.bak-\d+$/.test(name)).sort();
}

const templateLines = parseTemplate(fs.readFileSync(TEMPLATE, "utf8"));
for (const file of targets()) {
  if (!fs.existsSync(file)) { console.error(`${file}: not found`); process.exitCode = 1; continue; }
  const target = parseTarget(fs.readFileSync(file, "utf8"));
  const result = render(templateLines, target, path.basename(file));
  console.info(`${file}: ${target.values.size} keys set; ${result.missing.length} template keys not set; ${result.extra.length} extra keys`);
  if (result.filled.length) console.info(`  default filled: ${result.filled.join(" ")}`);
  if (result.missing.length) console.info(`  not set (needs a real value): ${result.missing.join(" ")}`);
  if (result.extra.length) console.info(`  extra (kept in section 12): ${result.extra.join(" ")}`);
  if (target.duplicates.size) console.info(`  duplicates (last value kept): ${[...target.duplicates].join(" ")}`);
  if (apply) {
    const backup = `${file}.bak-${Date.now()}`;
    fs.copyFileSync(file, backup);
    fs.writeFileSync(file, result.text, { mode: fs.statSync(file).mode });
    console.info(`  written; backup ${backup}`);
  }
}
if (!apply) console.info("Dry run: nothing written. Re-run with --apply.");
