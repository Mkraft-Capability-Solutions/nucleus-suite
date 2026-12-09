/**
 * Archives goal links that point an objective at itself (child = parent). The gap-filler seeder created five per company,
 * which made the OKR cascade a cycle and the OKR tree answer 422 for every company. Nothing is deleted: the rows are set to
 * record_status 'archived' (the tree reads active links only) and each company gets an audit_events row.
 *
 *   npx tsx scripts/admin/archive-self-goal-links.ts            dry run (counts only)
 *   npx tsx scripts/admin/archive-self-goal-links.ts --apply    writes
 *
 * Second pass: longer loops (A → B → … → A) through the effective parent the OKR tree uses (objectives.parent_objective_id,
 * else the active goal link — src/server/performance/okr.ts loadObjectiveTree). Each loop is broken at one member: its
 * active goal link is archived, or, when the parent comes from the objective itself, parent_objective_id is cleared (the
 * objective becomes top-level). Repeats until the cascade is a forest; one audit_events row per company.
 *
 * The audit row's entity is the company (the repair spans several links; their ids are in `before`).
 * Needs MIGRATION_DATABASE_URL (owner role). Prints counts only.
 */
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const ARCHIVED = "archived";

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required (owner role).");
  const apply = process.argv.includes("--apply");
  const pool = new Pool({ connectionString: url, max: 1 });
  const client = await pool.connect();
  try {
    await client.query("begin");
    const archived = await client.query<{ tenant_id: string; slug: string; ids: string[] }>(
      `with hit as (
         update goal_links l set record_status = $1, updated_at = now(), version = l.version + 1
          where l.child_objective_id = l.parent_objective_id and l.record_status <> $1
          returning l.tenant_id, l.id)
       select h.tenant_id::text, t.slug, array_agg(h.id::text order by h.id) ids from hit h join tenants t on t.id = h.tenant_id group by 1, 2 order by 2`,
      [ARCHIVED],
    );
    for (const row of archived.rows) {
      await client.query(
        `insert into audit_events (tenant_id, action, entity_type, entity_id, reason, correlation_id, before, after)
         values ($1::uuid, 'performance.goal_links.self_links_archived', 'goal_links', $1::uuid, $2, gen_random_uuid(), $3::jsonb, $4::jsonb)`,
        [row.tenant_id, "Data repair: goal links pointing an objective at itself made the OKR cascade a cycle",
          JSON.stringify({ recordStatus: "active", ids: row.ids }), JSON.stringify({ recordStatus: ARCHIVED })],
      );
      console.info(`${row.slug}: ${row.ids.length} self-referencing goal links archived`);
    }
    if (!archived.rows.length) console.info("No self-referencing goal links.");
    await breakLongerLoops(client);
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

type Edge = { tenant_id: string; id: string; column_parent: string | null; link_id: string | null; link_parent: string | null };

/** One loop in the parent map as an id list, or null for a forest. */
function findLoop(parentOf: ReadonlyMap<string, string | null>): string[] | null {
  const done = new Set<string>();
  for (const start of parentOf.keys()) {
    const path: string[] = []; const onPath = new Set<string>();
    let cursor: string | null = start;
    while (cursor !== null && parentOf.has(cursor) && !done.has(cursor)) {
      if (onPath.has(cursor)) return path.slice(path.indexOf(cursor));
      onPath.add(cursor); path.push(cursor); cursor = parentOf.get(cursor) ?? null;
    }
    path.forEach((id) => done.add(id));
  }
  return null;
}

async function breakLongerLoops(client: PoolClient): Promise<void> {
  const edges = (await client.query<Edge>(
    `select o.tenant_id::text, o.id::text, o.parent_objective_id::text column_parent, l.id::text link_id, l.parent_objective_id::text link_parent
       from objectives o left join lateral (select gl.id, gl.parent_objective_id from goal_links gl
         where gl.tenant_id = o.tenant_id and gl.child_objective_id = o.id and gl.record_status = 'active' order by gl.created_at desc, gl.id limit 1) l on true`)).rows;
  const byTenant = new Map<string, Edge[]>();
  for (const edge of edges) byTenant.set(edge.tenant_id, [...(byTenant.get(edge.tenant_id) ?? []), edge]);
  for (const [tenantId, list] of byTenant) {
    const parentOf = new Map(list.map((e) => [e.id, e.column_parent ?? e.link_parent]));
    const byId = new Map(list.map((e) => [e.id, e]));
    const links: string[] = []; const cleared: string[] = [];
    for (let loop = findLoop(parentOf); loop; loop = findLoop(parentOf)) {
      const viaLink = loop.map((id) => byId.get(id)!).find((e) => e.column_parent === null && e.link_id !== null); // ids come from this tenant's map
      const target = viaLink ?? byId.get(loop[0]!)!;
      if (viaLink) {
        await client.query(`update goal_links set record_status = $1, updated_at = now(), version = version + 1 where id = $2::uuid`, [ARCHIVED, viaLink.link_id]);
        links.push(viaLink.link_id!);
      } else {
        await client.query(`update objectives set parent_objective_id = null, updated_at = now() where id = $1::uuid`, [target.id]);
        cleared.push(target.id);
      }
      parentOf.set(target.id, viaLink ? null : target.link_parent);
      if (!viaLink) target.column_parent = null;
    }
    if (!links.length && !cleared.length) continue;
    await client.query(
      `insert into audit_events (tenant_id, action, entity_type, entity_id, reason, correlation_id, before, after)
       values ($1::uuid, 'performance.goal_links.loops_broken', 'goal_links', $1::uuid, $2, gen_random_uuid(), $3::jsonb, $4::jsonb)`,
      [tenantId, "Data repair: the OKR cascade contained a loop of objectives and could not be rolled up",
        JSON.stringify({ archivedLinkIds: links, clearedParentObjectiveIds: cleared }), JSON.stringify({ recordStatus: ARCHIVED, parentObjectiveId: null })],
    );
    const slug = (await client.query<{ slug: string }>("select slug from tenants where id = $1::uuid", [tenantId])).rows[0]?.slug ?? "company";
    console.info(`${slug}: ${links.length} looping goal link(s) archived, ${cleared.length} objective parent(s) cleared`);
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The repair failed.");
  process.exitCode = 1;
});
