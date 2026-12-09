import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '..', 'locales');
const locales = fs.readdirSync(root).filter((d) => fs.statSync(path.join(root, d)).isDirectory() && d !== 'en');
const files = fs.readdirSync(path.join(root, 'en')).filter((f) => f.endsWith('.json'));
const hasWords = (v: unknown) => /\p{L}{2}/u.test(String(v).replace(/\{[^}]*\}/g, ''));

function flatten(value: Record<string, unknown>, prefix = '', out: Record<string, unknown> = {}) {
  for (const [k, v] of Object.entries(value)) {
    const key = prefix ? `${prefix}\u0001${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v as Record<string, unknown>, key, out);
    else out[key] = v;
  }
  return out;
}

const read = (l: string, f: string) => flatten(JSON.parse(fs.readFileSync(path.join(root, l, f), 'utf8')));

describe('locale key parity with en', () => {
  for (const l of locales) {
    it(`${l} has every en key`, () => {
      const missing: string[] = [];
      for (const f of files) {
        const en = read('en', f);
        const loc = read(l, f);
        for (const [k, v] of Object.entries(en)) if (hasWords(v) && !(k in loc)) missing.push(`${f}:${k.replace(/\u0001/g, '.')}`);
      }
      expect(missing.slice(0, 20)).toEqual([]);
    });
  }
});
