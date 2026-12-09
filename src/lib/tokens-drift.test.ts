import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { generate, splice } from '../../scripts/tokens/build-tokens.mjs';
import catalog from '@/config/appearance.json';

const globals = fs.readFileSync(path.resolve(__dirname, '../app/(suite)/tokens.css'), 'utf8');

describe('theme tokens', () => {
  it('tokens.css theme blocks match appearance.json (run npm run tokens:build)', () => {
    expect(splice(globals, generate(catalog))).toBe(globals);
  });
  it('every theme defines the same token names', () => {
    const names = catalog.themes.map(t => Object.keys(t.tokens).sort().join(','));
    expect(new Set(names).size).toBe(1);
  });
});
