// Prints the structure of .env.local WITHOUT any value: line number, key, value length, and safe facts about connection strings.
const fs = require('node:fs');
const lines = fs.readFileSync('.env.local', 'utf8').split('\n');
const seen = new Map();
lines.forEach((raw, i) => {
  const n = i + 1;
  const line = raw.trim();
  if (!line) return console.log(`${String(n).padStart(3)}  (blank)`);
  if (line.startsWith('#')) return console.log(`${String(n).padStart(3)}  # comment: ${line.slice(0, 70)}`);
  const eq = line.indexOf('=');
  if (eq < 1) return console.log(`${String(n).padStart(3)}  ?? not KEY=VALUE`);
  const key = line.slice(0, eq).trim();
  let value = line.slice(eq + 1).trim().replace(/^['"]|['"]$/g, '');
  let facts = '';
  if (/^postgres(ql)?:\/\//.test(value)) {
    try {
      const u = new URL(value);
      const region = (u.hostname.match(/\.(c-\d+\.)?([a-z0-9-]+)\.(aws|azure)\.neon\.tech/) || [])[2] || '?';
      facts = ` [postgres user=${u.username ? 'set' : 'MISSING'} pooled=${u.hostname.includes('-pooler')} region=${region} db=${u.pathname.slice(1)} sslmode=${u.searchParams.get('sslmode') || 'none'}]`;
    } catch { facts = ' [postgres url: unparsable]'; }
  } else if (/^https?:\/\//.test(value)) {
    try { facts = ` [url host=${new URL(value).hostname}]`; } catch { facts = ' [url unparsable]'; }
  }
  const dup = seen.has(key) ? `  <-- DUPLICATE of line ${seen.get(key)}` : '';
  seen.set(key, seen.get(key) ?? n);
  console.log(`${String(n).padStart(3)}  ${key}  (value length ${value.length})${facts}${dup}`);
});
