import { config } from 'dotenv';
import { Pool } from 'pg';
import { drizzle as postgresDrizzle } from 'drizzle-orm/node-postgres';
import { migrate as postgresMigrate } from 'drizzle-orm/node-postgres/migrator';
import { neon } from '@neondatabase/serverless';
import { drizzle as neonDrizzle } from 'drizzle-orm/neon-http';
import { migrate as neonMigrate } from 'drizzle-orm/neon-http/migrator';
import { migrationConfigurationProblems, readRuntimeConfiguration } from '../src/lib/runtime-config';
import { verifyMigrationFiles, verifyAppliedMigrationHashes } from './database/migration-files';

config({ path: [process.env.NUCLEUS_ENV_FILE || '.env.local'], quiet: true });
async function ledgerHashes(pool: Pool): Promise<Set<string>> {
    const present = (await pool.query("select to_regclass('drizzle.migration_legacy_ledger') as relation")).rows[0].relation;
    return present ? new Set((await pool.query('select hash from drizzle.migration_legacy_ledger')).rows.map((r: { hash: string }) => r.hash)) : new Set();
}
async function main() {
    verifyMigrationFiles();
    if (!['neon', 'postgres'].includes(process.env.MIGRATION_DATABASE_DRIVER || 'neon')) throw new Error('Unsupported migration database driver.');
    const configuration = readRuntimeConfiguration();
    const problems = migrationConfigurationProblems(configuration);
    if (problems.length) throw new Error(problems.join('; '));
    if (process.env.MIGRATION_DATABASE_DRIVER === 'postgres') {
        const pool = new Pool({ connectionString: configuration.migrationDatabaseUrl, max: 1, connectionTimeoutMillis: 10000 });
        try {
            const exists = (await pool.query("select to_regclass('drizzle.__drizzle_migrations') as relation")).rows[0].relation;
            if (exists) await verifyAppliedMigrationHashes((await pool.query('select hash,created_at from drizzle.__drizzle_migrations')).rows, './db/migrations', await ledgerHashes(pool));
            await postgresMigrate(postgresDrizzle(pool), { migrationsFolder: './db/migrations' });
        }
        finally { await pool.end(); }
    } else {
        const client = neon(configuration.migrationDatabaseUrl!);
        const [exists] = await client`select to_regclass('drizzle.__drizzle_migrations') as relation`;
        if (exists.relation) {
            const [ledger] = await client`select to_regclass('drizzle.migration_legacy_ledger') as relation`;
            const legacy = ledger.relation ? await client`select hash from drizzle.migration_legacy_ledger` as Array<{hash:string}> : [];
            await verifyAppliedMigrationHashes(await client`select hash,created_at from drizzle.__drizzle_migrations` as Array<{hash:string;created_at:string}>, './db/migrations', new Set(legacy.map(r => r.hash)));
        }
        await neonMigrate(neonDrizzle(client), { migrationsFolder: './db/migrations' });
    }
    console.info('Nucleus database migrations applied successfully.');
}
void main().catch((error: unknown) => {
    // Connection details and SQL parameter values must never reach logs.
    const cause = (error as { cause?: { code?: string } })?.cause;
    console.error('Migration failed. Inspect configuration or database constraints.', cause?.code || 'MIGRATION_ERROR');
    if (process.env.MIGRATION_DEBUG === '1') {
        const inner = (error as { cause?: { message?: string } })?.cause?.message;
        const raw = `${error instanceof Error ? error.message : String(error)}${inner ? ` | cause: ${inner}` : ''}`;
        console.error('Detail:', raw.replace(/postgres(ql)?:\/\/\S+/gi, '<redacted-url>').replace(/\bparams?:.*$/gim, 'params: <redacted>').slice(0, 600));
    }
    process.exitCode = 1;
});
