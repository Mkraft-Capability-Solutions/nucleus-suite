/**
 * Removes duplicate document records of one company (owner-approved data repair, 2026-12-08).
 *
 *   npx tsx scripts/admin/fix-duplicate-documents.ts --tenant <slug>            dry run (counts and a sample, nothing written)
 *   npx tsx scripts/admin/fix-duplicate-documents.ts --tenant <slug> --apply    writes
 *
 * A duplicate is a second `documents` row with the same owner (employee or candidate), document type and `attributes.code`,
 * the natural key the coverage report uses (scripts/seed/coverage.ts). Per key one copy is kept: the copy a knowledge document
 * points at, else the one with the most versions, else the earliest. Every other row that references a removed copy (any
 * foreign key to documents.id, found from the catalog, not listed by hand) is re-pointed to the kept copy; the removed copies'
 * own versions are deleted with them (each copy is the same document, so the kept copy's versions are the history).
 *
 * Safety: one transaction; refuses and writes nothing if a removed version is still referenced after re-pointing; an
 * audit_events row records the repair. Storage objects of removed versions are counted, not deleted (the bucket clean-up is
 * the storage sweeper's job). Needs MIGRATION_DATABASE_URL (owner role). Prints counts and titles only.
 */
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const args = process.argv.slice(2);
const flag = (name: string) => { const index = args.indexOf(`--${name}`); return index >= 0 ? args[index + 1] : undefined; };
const apply = args.includes("--apply");
const SAMPLE_SIZE = 8;
const KEY = "coalesce(d.employee_id::text, '') || '|' || coalesce(d.candidate_id::text, '') || '|' || d.document_type_id::text || '|' || (d.attributes->>'code')";

type ForeignKey = { table: string; column: string };

async function count(client: PoolClient, sql: string, values: unknown[] = []): Promise<number> {
  return Number((await client.query<{ n: string }>(sql, values)).rows[0]?.n ?? 0);
}

/** Every column that references the given table's id, from the catalog. */
async function referencesTo(client: PoolClient, target: string): Promise<ForeignKey[]> {
  return (await client.query<ForeignKey>(
    `select cl.relname as "table", a.attname as "column"
       from pg_constraint c
       join pg_class cl on cl.oid = c.conrelid join pg_namespace n on n.oid = cl.relnamespace
       join pg_class rt on rt.oid = c.confrelid
       join lateral unnest(c.conkey, c.confkey) as k(src, dst) on true
       join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.src
       join pg_attribute ra on ra.attrelid = c.confrelid and ra.attnum = k.dst
      where c.contype = 'f' and n.nspname = 'public' and rt.relname = $1 and ra.attname = 'id'
      order by 1, 2`, [target])).rows;
}

async function main(): Promise<void> {
  const slug = flag("tenant");
  if (!slug) throw new Error("Pass --tenant <slug> [--apply].");
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required (owner role).");
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 15_000 });
  const client = await pool.connect();
  try {
    await client.query("begin");
    const tenant = (await client.query<{ id: string }>("select id from tenants where slug = $1", [slug])).rows[0];
    if (!tenant) throw new Error(`No company with slug ${slug}.`);
    await client.query("select set_config('app.tenant_id', $1, true)", [tenant.id]);

    await client.query(`create temp table doc_rank on commit drop as
      select d.id, ${KEY} as natural_key,
             row_number() over (partition by ${KEY}
               order by (exists (select 1 from knowledge_documents k where k.document_id = d.id)) desc,
                        (select count(*) from document_versions v where v.document_id = d.id) desc, d.created_at, d.id) as n
        from documents d where d.tenant_id = $1 and d.attributes->>'code' is not null`, [tenant.id]);
    await client.query(`create temp table doc_map on commit drop as
      select r.id as removed_id, k.id as kept_id from doc_rank r join doc_rank k on k.natural_key = r.natural_key and k.n = 1 where r.n > 1`);
    const removed = await count(client, "select count(*) n from doc_map");
    const keys = await count(client, "select count(distinct kept_id) n from doc_map");
    console.info(`${slug}: ${keys} documents stored more than once; ${removed} surplus copies`);
    if (removed === 0) { await client.query("rollback"); console.info("Nothing to repair."); return; }

    // Per title: how many documents carry it and how many copies each has.
    const sample = (await client.query<{ title: string; type: string; documents: string; copies: string }>(
      `select title, type, count(*)::text documents, string_agg(distinct copies::text, ',') copies from (
         select coalesce(d.attributes->>'title', d.attributes->>'code') title, coalesce(t.attributes->>'code', '') type, count(*) + 1 copies
           from doc_map m join documents d on d.id = m.kept_id left join document_types t on t.id = d.document_type_id
          group by m.kept_id, 1, 2) per_document
        group by 1, 2 order by count(*) desc, 1 limit ${SAMPLE_SIZE}`)).rows;
    for (const s of sample) console.info(`  [${s.type}] ${s.title}: ${s.documents} documents, ${s.copies} copies each`);

    const changed: Record<string, number> = {};
    const add = (label: string, n: number | null) => { if (n) changed[label] = (changed[label] ?? 0) + n; };
    // 1. Re-point every reference to a removed copy (except its own versions, removed below).
    for (const fk of await referencesTo(client, "documents")) {
      if (fk.table === "document_versions" && fk.column === "document_id") continue;
      add(`${fk.table}.${fk.column} re-pointed`, (await client.query(
        `update "${fk.table}" x set "${fk.column}" = m.kept_id from doc_map m where x."${fk.column}" = m.removed_id`)).rowCount);
    }
    // 2. The removed copies' versions: nothing may still reference them.
    await client.query("create temp table ver_gone on commit drop as select v.id, v.attributes->>'object_key' as object_key from document_versions v join doc_map m on m.removed_id = v.document_id");
    for (const fk of await referencesTo(client, "document_versions")) {
      const n = await count(client, `select count(*) n from "${fk.table}" where "${fk.column}" in (select id from ver_gone)`);
      if (n > 0) throw new Error(`Refused: ${n} rows of ${fk.table}.${fk.column} reference versions of the duplicate copies; nothing was changed.`);
    }
    const objects = await count(client, "select count(*) n from ver_gone where object_key is not null");
    add("document_versions deleted", (await client.query("delete from document_versions where id in (select id from ver_gone)")).rowCount);
    add("documents deleted", (await client.query("delete from documents where id in (select removed_id from doc_map)")).rowCount);
    await client.query(
      `insert into audit_events (tenant_id, action, entity_type, entity_id, reason, correlation_id, before, after)
       values ($1::uuid, 'documents.duplicate_copies_removed', 'tenant', $1::uuid, $2, gen_random_uuid(), $3::jsonb, $4::jsonb)`,
      [tenant.id, "Owner-approved repair: duplicate document records from repeated seed runs",
        JSON.stringify({ duplicatedDocuments: keys, surplusCopies: removed }), JSON.stringify({ changed, orphanedStorageObjects: objects })]);
    const left = await count(client, `select count(*) n from (select 1 from documents d where d.tenant_id = $1 and d.attributes->>'code' is not null group by ${KEY} having count(*) > 1) x`, [tenant.id]);
    console.info(`changed: ${JSON.stringify(changed)}; storage objects left for the sweeper: ${objects}; duplicate keys now ${left}`);
    if (left !== 0) throw new Error("Refused: duplicates remain after the repair; nothing was changed.");
    if (apply) { await client.query("commit"); console.info("Applied."); }
    else { await client.query("rollback"); console.info("Dry run: rolled back. Re-run with --apply."); }
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The repair failed.");
  process.exitCode = 1;
});
