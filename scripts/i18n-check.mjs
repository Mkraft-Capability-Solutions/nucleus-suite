#!/usr/bin/env node
// Summarises locale parity: for every namespace file, counts keys present in en but missing in each locale
// and values identical to English (possible untranslated copies). Exit 1 when any key is missing.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..', 'src', 'locales');
const locales = fs.readdirSync(root).filter((d) => fs.statSync(path.join(root, d)).isDirectory() && d !== 'en');
const hasWords = (v) => /\p{L}{2}/u.test(String(v).replace(/\{[^}]*\}/g, ''));

function flatten(value, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(value)) {
    const key = prefix ? `${prefix}\u0001${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out[key] = v;
  }
  return out;
}

const files = fs.readdirSync(path.join(root, 'en')).filter((f) => f.endsWith('.json'));
const totals = Object.fromEntries(locales.map((l) => [l, { missing: 0, identical: 0 }]));
for (const file of files) {
  const en = flatten(JSON.parse(fs.readFileSync(path.join(root, 'en', file), 'utf8')));
  for (const l of locales) {
    const loc = flatten(JSON.parse(fs.readFileSync(path.join(root, l, file), 'utf8')));
    for (const [k, v] of Object.entries(en)) {
      if (!hasWords(v)) continue;
      if (!(k in loc)) totals[l].missing += 1;
      else if (loc[k] === v) totals[l].identical += 1;
    }
  }
}
console.table(totals);
if (Object.values(totals).some((t) => t.missing > 0)) process.exit(1);
