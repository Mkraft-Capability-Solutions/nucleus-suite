// Copies selected values from an env file (default .env.local; pass .env.prod as the first argument) to the Vercel project's
// PRODUCTION environment. Prints NAMES only, never a value.
// Run from the repo root (you must be logged in to the Vercel CLI and the project linked):  node <this file> [.env.prod]
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const crypto = require('node:crypto');

const parse = (text) => Object.fromEntries(text.split('\n').map((l) => l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].trim().replace(/^['"]|['"]$/g, '')]));
const ENV_FILE = process.argv[2] || '.env.local';
const env = parse(fs.readFileSync(ENV_FILE, 'utf8'));

const COPY = ['DATABASE_URL', 'MIGRATION_DATABASE_URL', 'MIGRATION_DATABASE_DRIVER', 'PLATFORM_IDENTITY_PEPPER', 'PLATFORM_SECRET_ENCRYPTION_KEY',
  'AWS_ENDPOINT_URL_S3', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_REGION', 'S3_BUCKET'];
// Needed in production but absent from .env.local: generated here, set in Vercel only, never printed.
const GENERATE = ['CRON_SECRET', 'DOCUMENT_URL_SIGNING_SECRET'];

const host = (v) => { try { return new URL(v).hostname; } catch { return ''; } };
for (const key of ['DATABASE_URL', 'MIGRATION_DATABASE_URL']) {
  if (!env[key]) { console.error(`${key} is missing in ${ENV_FILE}. Nothing pushed.`); process.exit(1); }
  if (host(env[key]).includes('us-east-2')) { console.error(`${key} in ${ENV_FILE} still points at the old Ohio database. Nothing pushed.`); process.exit(1); }
}

const existing = spawnSync('npx', ['vercel', 'env', 'ls', 'production'], { encoding: 'utf8' }).stdout || '';
const has = (name) => new RegExp(`^\\s*${name}\\s`, 'm').test(existing);

function setVar(name, value) {
  const r = spawnSync('npx', ['vercel', 'env', 'add', name, 'production', '--force'], { input: value, encoding: 'utf8' });
  console.log(`${r.status === 0 ? 'set    ' : 'FAILED '} ${name}`);
  if (r.status !== 0) console.error((r.stderr || '').split('\n').filter((l) => !/postgres|secret|key/i.test(l)).slice(0, 2).join('\n'));
}

for (const name of COPY) { if (env[name]) setVar(name, env[name]); else console.log(`skip    ${name} (not in .env.local)`); }
for (const name of GENERATE) {
  if (has(name)) console.log(`kept    ${name} (already in Vercel)`);
  else setVar(name, crypto.randomBytes(32).toString('hex'));
}
console.log('\nDone. Production keeps BETTER_AUTH_URL, GEMINI_* and the rest as they were. Redeploy for the new values to apply.');
