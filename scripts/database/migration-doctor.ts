/** READ-ONLY: compares drizzle.__drizzle_migrations with the journal and says which verifier check would throw. */
import { config } from 'dotenv';
import { Pool } from 'pg';
import { migrationConfigurationProblems, readRuntimeConfiguration } from '../../src/lib/runtime-config';
import { classifyApplied, classifyJournal, legacyCandidates, offendingRows, type AppliedRow } from '../../src/server/setup/migration-state';
import { loadJournalFiles, verifyMigrationFiles } from './migration-files';

config({ path: [process.env.NUCLEUS_ENV_FILE || '.env.local'], quiet: true });

async function main(): Promise<void> {
    verifyMigrationFiles();
    const configuration = readRuntimeConfiguration();
    const problems = migrationConfigurationProblems(configuration);
    if (problems.length) throw new Error(problems.join('; '));
    const pool = new Pool({ connectionString: configuration.migrationDatabaseUrl, max: 1, connectionTimeoutMillis: 10000 });
    const client = await pool.connect();
    try {
        await client.query('begin transaction read only');
        const files = loadJournalFiles();
        const has = (await client.query("select to_regclass('drizzle.__drizzle_migrations') r")).rows[0].r;
        const rows: AppliedRow[] = has ? (await client.query('select id, hash, created_at from drizzle.__drizzle_migrations order by created_at')).rows : [];
        const ledgerPresent = (await client.query("select to_regclass('drizzle.migration_legacy_ledger') r")).rows[0].r;
        const ledger = new Set<string>(ledgerPresent ? (await client.query('select hash from drizzle.migration_legacy_ledger')).rows.map((r: { hash: string }) => r.hash) : []);
        const applied = classifyApplied(rows, files, ledger);
        console.info(`Applied rows: ${rows.length}  Journal entries: ${files.length}  Ledger-listed legacy hashes: ${ledger.size}`);
        console.info('\nApplied rows');
        for (const c of applied) console.info(`  id=${c.row.id ?? '?'} at=${c.row.created_at} ${c.row.hash.slice(0, 8)}  ${c.kind}${'tag' in c ? `  ${c.tag}` : '  no matching file'}`);
        console.info('\nJournal entries');
        for (const j of classifyJournal(files, rows)) if (j.status !== 'applied') console.info(`  ${j.entry.tag}  ${j.status}`);
        const bad = offendingRows(applied);
        console.info(`\nverifyAppliedMigrationHashes: ${bad.length ? `WOULD THROW (${bad.length} row(s): ${bad.map((b) => `${b.row.hash.slice(0, 8)}/${b.kind}`).join(', ')})` : 'passes'}`);
        const fixable = legacyCandidates(applied).length;
        console.info(`Ledger-recordable rows: ${fixable}. Hash-changed rows (cannot be ledgered): ${bad.filter((b) => b.kind === 'hash-changed').length}.`);
        await client.query('rollback');
    } finally { client.release(); await pool.end(); }
}
void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message.replace(/postgres(ql)?:\/\/\S+/gi, '<redacted-url>') : 'doctor failed'); process.exitCode = 1; });
