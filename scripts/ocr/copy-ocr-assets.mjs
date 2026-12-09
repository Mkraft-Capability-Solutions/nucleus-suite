#!/usr/bin/env node
/**
 * Self-hosts the OCR runtime used to read scanned resumes in the browser (src/lib/resume/fileText.ts):
 * the tesseract.js worker, the tesseract.js-core LSTM builds and the English language data are copied from
 * node_modules into public/ocr, so text recognition never loads code or data from a third-party CDN. It
 * works offline and under the Content-Security-Policy in next.config.mjs (worker-src 'self', script-src
 * 'self' 'wasm-unsafe-eval', connect-src 'self').
 *
 * Idempotent: files whose bytes already match are left alone and files no longer part of the runtime are
 * removed. `--check` only reports (exit 1 when public/ocr is out of date). `--if-present` skips quietly when
 * the packages are not installed (a production-only install), so it never breaks `npm install`.
 * Runs on `npm run ocr:assets`, after `npm install` (postinstall, with --if-present) and before
 * `npm run build` (prebuild, strict). public/ocr is git-ignored.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
/** Served at /ocr (see OCR_ASSETS in src/lib/resume/fileText.ts). */
export const OCR_PUBLIC_DIR = path.join(ROOT, "public", "ocr");
/**
 * tesseract.js loads one of these in LSTM-only mode, chosen by the device's WebAssembly support
 * (relaxed SIMD, SIMD, neither); see tesseract.js src/worker-script/browser/getCore.js.
 */
const CORE_FILES = ["tesseract-core-relaxedsimd-lstm.wasm.js", "tesseract-core-simd-lstm.wasm.js", "tesseract-core-lstm.wasm.js"];
/** Recognition languages and the model build tesseract.js uses for LSTM-only mode (integer "best" models). */
const LANGUAGES = ["eng"];
const LANGUAGE_MODEL = "4.0.0_best_int";

/** Every file of the runtime: absolute source path and destination relative to public/ocr. */
export function ocrAssetPlan() {
  const require = createRequire(path.join(ROOT, "package.json"));
  const tesseractPackage = require.resolve("tesseract.js/package.json");
  const tesseractDir = path.dirname(tesseractPackage);
  // The core build must be the one this tesseract.js release depends on.
  const coreDir = path.dirname(createRequire(tesseractPackage).resolve("tesseract.js-core/package.json"));
  return [
    { from: path.join(tesseractDir, "dist", "worker.min.js"), to: "worker.min.js" },
    ...CORE_FILES.map((file) => ({ from: path.join(coreDir, file), to: `core/${file}` })),
    ...LANGUAGES.map((language) => ({
      from: path.join(path.dirname(require.resolve(`@tesseract.js-data/${language}/package.json`)), LANGUAGE_MODEL, `${language}.traineddata.gz`),
      to: `lang/${language}.traineddata.gz`,
    })),
  ];
}

const digest = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const sameFile = (from, to) => fs.existsSync(to) && fs.statSync(to).size === fs.statSync(from).size && digest(to) === digest(from);

function listFiles(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? listFiles(full, base) : [path.relative(base, full).split(path.sep).join("/")];
  });
}

function removeEmptyDirs(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) if (entry.isDirectory()) removeEmptyDirs(path.join(dir, entry.name));
  if (dir !== OCR_PUBLIC_DIR && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
}

export function syncOcrAssets({ check = false } = {}) {
  const plan = ocrAssetPlan();
  const wanted = new Set(plan.map((item) => item.to));
  const copied = [];
  const stale = listFiles(OCR_PUBLIC_DIR).filter((file) => !wanted.has(file));
  let bytes = 0;
  for (const item of plan) {
    if (!fs.existsSync(item.from)) throw new Error(`OCR asset source is missing: ${path.relative(ROOT, item.from)}. Run npm install.`);
    const to = path.join(OCR_PUBLIC_DIR, item.to);
    bytes += fs.statSync(item.from).size;
    if (sameFile(item.from, to)) continue;
    copied.push(item.to);
    if (check) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(item.from, to);
  }
  if (!check) {
    for (const file of stale) fs.rmSync(path.join(OCR_PUBLIC_DIR, file));
    if (fs.existsSync(OCR_PUBLIC_DIR)) removeEmptyDirs(OCR_PUBLIC_DIR);
  }
  return { files: plan.length, bytes, copied, stale };
}

/** Sources that are not installed, or [] when the whole runtime can be copied. */
export function missingOcrSources() {
  try {
    return ocrAssetPlan().filter((item) => !fs.existsSync(item.from)).map((item) => path.relative(ROOT, item.from));
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const check = process.argv.includes("--check");
  const missing = missingOcrSources();
  if (missing.length > 0 && process.argv.includes("--if-present")) {
    console.log(`OCR assets not copied (packages not installed: ${missing.join(", ")}). Run npm run ocr:assets after a full install.`);
    process.exit(0);
  }
  const result = syncOcrAssets({ check });
  const size = `${(result.bytes / 1024 / 1024).toFixed(1)} MB`;
  const where = path.relative(ROOT, OCR_PUBLIC_DIR);
  if (check) {
    const outdated = [...result.copied, ...result.stale];
    console.log(outdated.length ? `${where} is out of date: ${outdated.join(", ")}` : `${where} is up to date (${result.files} files, ${size}).`);
    process.exit(outdated.length ? 1 : 0);
  }
  console.log(`${where}: ${result.copied.length} copied, ${result.stale.length} removed, ${result.files - result.copied.length} unchanged (${result.files} files, ${size}).`);
}
