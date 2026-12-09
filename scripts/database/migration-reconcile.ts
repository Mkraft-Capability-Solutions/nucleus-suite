/**
 * Opt-in repair for a ledger that holds rows the journal does not know. Default is --dry-run.
 * --apply: (1) creates drizzle.migration_legacy_ledger and records journal-unknown rows (never edits/deletes
 * __drizzle_migrations rows), (2) applies truly pending migrations in journal order, one transaction each, and records
 * each in __drizzle_migrations exactly as Drizzle does (sha256, journal `when`).
 */
import { config } from 'dotenv';
import { Pool } from 'pg';
import { readFileSync } from 'node:fs';
import { migrationConfigurationProblems, readRuntimeConfiguration } from '../../src/lib/runtime-config';
import { classifyApplied, legacyCandidates, offendingRows, trulyPending, type AppliedRow } from '../../src/server/setup/migration-state';
import { loadJournalFiles, verifyMigrationFiles } from './migration-files';

config({ path: [process.env.NUCLEUS_ENV_FILE || '.env.local'], quiet: true });
const APPLY = process.argv.includes('--apply');

async function main(): Promise<void> {
    verifyMigrationFiles();
    const configuration = readRuntimeConfiguration();
    const problems = migrationConfigurationProblems(configuration);
    if (problems.length) throw new Error(problems.join('; '));
    const pool = new Pool({ connectionString: configuration.migrationDatabaseUrl, max: 1, connectionTimeoutMillis: 10000 });
    const client = await pool.connect();
    try {
        const files = loadJournalFiles();
        const rows: AppliedRow[] = (await client.query('select id, hash, created_at from drizzle.__drizzle_migrations order by created_at')).rows;
        const ledgerPresent = (await client.query("select to_regclass('drizzle.migration_legacy_ledger') r")).rows[0].r;
        const ledger = new Set<string>(ledgerPresent ? (await client.query('select hash from drizzle.migration_legacy_ledger')).rows.map((r: { hash: string }) => r.hash) : []);
        const classes = classifyApplied(rows, files, ledger);
        const changed = classes.filter((c) => c.kind === 'hash-changed');
        if (changed.length) throw new Error(`Applied SQL was edited (${changed.map((c) => 'tag' in c ? c.tag : '?').join(', ')}). Restore the original file; reconcile will not hide that.`);
        const toRecord = legacyCandidates(classes);
        const pending = trulyPending(files, rows);
        console.info(`${APPLY ? 'APPLY' : 'DRY RUN'}: legacy rows to record: ${toRecord.length}; migrations to apply: ${pending.map((p) => p.tag).join(', ') || 'none'}`);
        for (const r of toRecord) console.info(`  ledger <- id=${r.id ?? '?'} ${r.hash.slice(0, 8)} at=${r.created_at}`);
        if (!APPLY) { console.info('Nothing written. Re-run with --apply.'); return; }

        await client.query('begin');
        try {
            await client.query('create table if not exists drizzle.migration_legacy_ledger (hash text primary key, created_at bigint not null, drizzle_id integer, matched_tag text, recorded_at timestamptz not null default now())');
            for (const r of toRecord) {
                const tag = files.find((f) => f.hash === r.hash)?.tag ?? null;
                await client.query('insert into drizzle.migration_legacy_ledger (hash, created_at, drizzle_id, matched_tag) values ($1,$2,$3,$4) on conflict (hash) do nothing', [r.hash, r.created_at, r.id ?? null, tag]);
            }
            await client.query('commit');
        } catch (e) { await client.query('rollback'); throw e; }

        for (const m of pending) {
            await client.query('begin');
            try {
                const sql = readFileSync(`./db/migrations/${m.tag}.sql`, 'utf8');
                for (const statement of sql.split('--> statement-breakpoint')) if (statement.trim()) await client.query(statement);
                await client.query('insert into drizzle.__drizzle_migrations (hash, created_at) values ($1,$2)', [m.hash, m.when]);
                await client.query('commit');
                console.info(`  applied ${m.tag}`);
            } catch (e) { await client.query('rollback'); throw new Error(`${m.tag} failed and was rolled back: ${e instanceof Error ? e.message.slice(0, 300) : 'error'}`); }
        }
        const after = classifyApplied((await client.query('select id, hash, created_at from drizzle.__drizzle_migrations')).rows, files, new Set((await client.query('select hash from drizzle.migration_legacy_ledger')).rows.map((r: { hash: string }) => r.hash)));
        console.info(`Verifier after reconcile: ${offendingRows(after).length ? 'STILL FAILS' : 'passes'}`);
    } finally { client.release(); await pool.end(); }
}
void main().catch((error: unknown) => { console.error(error instanceof Error ? error.message.replace(/postgres(ql)?:\/\/\S+/gi, '<redacted-url>') : 'reconcile failed'); process.exitCode = 1; });
