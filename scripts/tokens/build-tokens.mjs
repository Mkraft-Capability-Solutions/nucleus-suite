// Generates the theme CSS variable blocks in src/app/(suite)/tokens.css from src/config/appearance.json, the only
// place theme colour values live. `--check` fails (exit 1) when the generated region is out of date.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const catalogPath = path.join(root, 'src/config/appearance.json');
const cssPath = path.join(root, 'src/app/(suite)/tokens.css');
export const BEGIN = '/* tokens:begin (generated from src/config/appearance.json by `npm run tokens:build`; do not edit) */';
export const END = '/* tokens:end */';
const BASE_LIGHT = 'light';
const BASE_DARK = 'dark';

const decls = (tokens, indent = '  ') => Object.entries(tokens).map(([k, v]) => `${indent}${k}: ${v};`).join('\n');

export function generate(catalog) {
  const byId = Object.fromEntries(catalog.themes.map(t => [t.id, t]));
  const light = byId[BASE_LIGHT];
  const dark = byId[BASE_DARK];
  if (!light || !dark) throw new Error(`appearance.json must define the "${BASE_LIGHT}" and "${BASE_DARK}" themes`);
  const blocks = [
    // Theme-invariant colour palette (fixed accents, on-colour whites, translucent overlays); inherited by every theme.
    `:root {\n${decls(catalog.palette ?? {})}\n}`,
    `:root {\n  color-scheme: light;\n${decls(light.tokens)}\n}`,
    `[data-theme="dark"] {\n  color-scheme: dark;\n${decls(dark.tokens)}\n}`,
    ...catalog.themes.map(t => `:root[data-appearance="${t.id}"] {\n  color-scheme: ${t.mode};\n${decls(t.tokens)}\n}`),
  ];
  return `${BEGIN}\n${blocks.join('\n\n')}\n${END}`;
}

export function tokenNames(catalog) {
  return new Set(catalog.themes.flatMap(t => Object.keys(t.tokens)));
}

export function splice(css, region) {
  const start = css.indexOf(BEGIN);
  const end = css.indexOf(END);
  if (start === -1 || end === -1) {
    // First run: the region goes right after the (mandatory first) @import so the import stays valid.
    const imp = css.match(/^@import[^\n]*\);\n/m);
    const at = imp ? imp.index + imp[0].length : 0;
    return `${css.slice(0, at)}\n${region}\n${css.slice(at)}`;
  }
  return css.slice(0, start) + region + css.slice(end + END.length);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
  const css = fs.readFileSync(cssPath, 'utf8');
  const next = splice(css, generate(catalog));
  if (process.argv.includes('--check')) {
    if (next !== css) { console.error('tokens.css theme blocks drifted from appearance.json: run `npm run tokens:build`.'); process.exit(1); }
    console.log('tokens: in sync');
  } else {
    fs.writeFileSync(cssPath, next);
    console.log('tokens: tokens.css regenerated');
  }
}
