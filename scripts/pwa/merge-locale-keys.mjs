// Merges the components.Pwa namespace into every locale's interface.json.
// Each file is re-read immediately before writing so concurrent edits by others are preserved.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const NAMESPACE = 'components.Pwa';
const keys = JSON.parse(await readFile(path.join(root, 'scripts/pwa/pwa-locale-keys.json'), 'utf8'));
const expected = Object.keys(keys.en).sort().join(',');

for (const [locale, messages] of Object.entries(keys)) {
  if (Object.keys(messages).sort().join(',') !== expected) throw new Error(`Key mismatch for ${locale}`);
  const file = path.join(root, 'src/locales', locale, 'interface.json');
  const current = JSON.parse(await readFile(file, 'utf8'));
  current[NAMESPACE] = { ...(current[NAMESPACE] ?? {}), ...messages };
  await writeFile(file, `${JSON.stringify(current, null, 2)}\n`);
  process.stdout.write(`${locale}: ${Object.keys(messages).length} keys\n`);
}
