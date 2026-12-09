import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { classifyApplied, offendingRows, type JournalFile } from '../../src/server/setup/migration-state';
/** Fail before connecting when SQL files and the authoritative journal disagree. */
export function verifyMigrationFiles(folder = './db/migrations') {
    const journal = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, 'utf8')) as { entries: Array<{ idx: number; when: number; tag: string }> };
    const actual = readdirSync(folder).filter(name => name.endsWith('.sql')).sort();
    const expected = journal.entries.map(entry => `${entry.tag}.sql`);
    if (new Set(expected).size !== expected.length || actual.join('\n') !== [...expected].sort().join('\n')) throw new Error('Migration journal and SQL files do not match. Review missing or duplicate entries before migrating.');
    journal.entries.forEach((entry, index) => {
        if (entry.idx !== index || (index > 0 && entry.when <= journal.entries[index - 1].when)) throw new Error('Migration journal ordering is invalid.');
    });
    return expected;
}

/** Journal entries with the SHA-256 Drizzle records for each file. */
export function loadJournalFiles(folder = './db/migrations'): JournalFile[] {
    const journal = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, 'utf8')) as { entries: Array<{ idx: number; when: number; tag: string }> };
    return journal.entries.map(entry => ({ ...entry, hash: createHash('sha256').update(readFileSync(`${folder}/${entry.tag}.sql`, 'utf8')).digest('hex') }));
}

/** Drizzle orders migrations by timestamp; also reject edits to applied SQL. Ledger-listed legacy hashes are accepted. */
export async function verifyAppliedMigrationHashes(
    rows: Array<{ hash: string; created_at: string | number }>,
    folder = './db/migrations',
    ledgerHashes: ReadonlySet<string> = new Set(),
) {
    const bad = offendingRows(classifyApplied(rows, loadJournalFiles(folder), ledgerHashes));
    if (bad.length) {
        const detail = bad.map(b => `${b.row.hash.slice(0, 8)}@${b.row.created_at}:${b.kind}${'tag' in b && b.tag ? `(${b.tag})` : ''}`).join(', ');
        throw new Error(`An applied migration is missing or has changed (${detail}). Run npm run db:doctor, then npm run db:reconcile.`);
    }
}
