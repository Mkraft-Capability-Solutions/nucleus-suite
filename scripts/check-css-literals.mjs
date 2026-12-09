// Fails when a component CSS module contains a raw colour literal (hex, rgb[a], hsl[a]). Colours come from the design
// tokens defined in src/config/appearance.json (themes + palette) and generated into src/app/(suite)/tokens.css.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LITERAL = /(?<![\w&%-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])|\b(?:rgba?|hsla?)\(\s*[\d.]/g;

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(full);
    else if (entry.name.endsWith('.module.css')) yield full;
  }
}

const offenders = [];
for (const file of walk(path.join(root, 'src'))) {
  fs.readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/url\([^)]*\)/g, m => ' '.repeat(m.length))
    .split('\n').forEach((line, i) => { if (/\{\s*$/.test(line)) return; for (const m of line.matchAll(LITERAL)) offenders.push(`${path.relative(root, file)}:${i + 1}: ${m[0]}`); });
}
if (offenders.length) {
  console.error(`Raw colour literals in CSS modules (${offenders.length}); use a token from src/config/appearance.json:\n${offenders.join('\n')}`);
  process.exit(1);
}
console.log('check:css-literals: no colour literals in src/**/*.module.css');
