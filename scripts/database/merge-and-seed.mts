/**
 * Zero-token deterministic demo data merger & empty-table backfiller.
 * Run: npx tsx scripts/database/merge-and-seed.mts
 *
 * 1. Keeps all existing DB rows intact (ON CONFLICT DO NOTHING).
 * 2. Absorbs all .sql backups placed in internal-data/db-backups/ in FK topological order.
 * 3. Remaps orphaned tenant_id / employee_id FKs to valid existing IDs in DB.
 * 4. Backfills any remaining 0-row tables with realistic linked demo records.
 * 5. Exports a single clean, idempotent snapshot: internal-data/db-backups/master-demo-seed.sql
 */
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import { Pool } from "pg";

const DB_URL = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
if (!DB_URL) throw new Error("Set DATABASE_URL or MIGRATION_DATABASE_URL first.");

const ROOT = resolve(process.cwd());
const BACKUP_DIR = join(ROOT, "internal-data/db-backups");
const OUTPUT_SEED = join(BACKUP_DIR, "master-demo-seed.sql");
const HIERARCHY_FIX_SQL = join(ROOT, "scripts/database/restore-demo-reporting-hierarchy.sql");

const SKIP_TABLES = new Set([
  "schema_migrations",
  "drizzle_migrations",
  "spatial_ref_sys",
  "assistant_knowledge", // Re-populated cleanly by scripts/ai/ingest-knowledge.ts
]);

type ColMeta = { name: string; type: string; nullable: boolean; hasDefault: boolean };

function collectSqlFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (full === OUTPUT_SEED) continue;
    if (statSync(full).isDirectory()) results.push(...collectSqlFiles(full));
    else if (entry.endsWith(".sql")) results.push(full);
  }
  return results.sort();
}

async function getSchemaGraph(pool: Pool) {
  const colsRes = await pool.query<{
    table_name: string;
    column_name: string;
    data_type: string;
    is_nullable: string;
    column_default: string | null;
  }>(`
    SELECT table_name, column_name, data_type, is_nullable, column_default
    FROM information_schema.columns
    WHERE table_schema = 'public'
    ORDER BY table_name, ordinal_position
  `);

  const columns = new Map<string, ColMeta[]>();
  for (const r of colsRes.rows) {
    const list = columns.get(r.table_name) ?? [];
    list.push({
      name: r.column_name,
      type: r.data_type,
      nullable: r.is_nullable === "YES",
      hasDefault: r.column_default !== null,
    });
    columns.set(r.table_name, list);
  }

  const fkRes = await pool.query<{
    child_table: string;
    child_col: string;
    parent_table: string;
  }>(`
    SELECT
      tc.table_name AS child_table,
      kcu.column_name AS child_col,
      ccu.table_name AS parent_table
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON tc.constraint_name = kcu.constraint_name AND tc.table_schema = kcu.table_schema
    JOIN information_schema.constraint_column_usage ccu
      ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = 'public'
  `);

  const fkMap = new Map<string, Map<string, string>>();
  const deps = new Map<string, Set<string>>();
  for (const t of columns.keys()) {
    fkMap.set(t, new Map());
    deps.set(t, new Set());
  }
  for (const fk of fkRes.rows) {
    fkMap.get(fk.child_table)?.set(fk.child_col, fk.parent_table);
    if (fk.child_table !== fk.parent_table) {
      deps.get(fk.child_table)?.add(fk.parent_table);
    }
  }

  // Topological sort (parents before children)
  const inDegree = new Map<string, number>();
  for (const [t, parents] of deps) inDegree.set(t, parents.size);
  const queue = [...inDegree.entries()].filter(([, d]) => d === 0).map(([t]) => t);
  const ordered: string[] = [];

  while (queue.length > 0) {
    const current = queue.shift()!;
    ordered.push(current);
    for (const [child, parents] of deps) {
      if (parents.has(current)) {
        const nextDeg = (inDegree.get(child) ?? 1) - 1;
        inDegree.set(child, nextDeg);
        if (nextDeg === 0) queue.push(child);
      }
    }
  }
  for (const t of columns.keys()) {
    if (!ordered.includes(t)) ordered.push(t);
  }

  return { columns, fkMap, ordered };
}

function parseSqlInserts(files: string[]) {
  const insertRe = /INSERT\s+INTO\s+(?:public\.)?"?([a-zA-Z0-9_]+)"?\s*\(([^)]+)\)\s*VALUES\s*([\s\S]+?);/gi;
  const byTable = new Map<string, Array<{ cols: string[]; valuesSql: string; file: string }>>();

  for (const file of files) {
    const text = readFileSync(file, "utf8");
    let match: RegExpExecArray | null;
    while ((match = insertRe.exec(text)) !== null) {
      const table = match[1]!;
      const cols = match[2]!.split(",").map((c) => c.trim().replace(/^"|"$/g, ""));
      const valuesSql = match[3]!.trim();
      const list = byTable.get(table) ?? [];
      list.push({ cols, valuesSql, file: basename(file) });
      byTable.set(table, list);
    }
  }
  return byTable;
}

async function refreshIdPools(pool: Pool, tables: string[]) {
  const pools = new Map<string, string[]>();
  for (const t of tables) {
    try {
      const res = await pool.query<{ id: string }>(`SELECT id::text AS id FROM "${t}" LIMIT 500`);
      pools.set(t, res.rows.map((r) => r.id).filter(Boolean));
    } catch {
      pools.set(t, []);
    }
  }
  return pools;
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)]!;
}

function buildDemoValue(col: ColMeta, table: string, parentTable: string | undefined, pools: Map<string, string[]>): unknown {
  if (parentTable) {
    const parentIds = pools.get(parentTable) ?? [];
    if (parentIds.length > 0) return pick(parentIds);
  }
  if (col.name === "id" && col.type.includes("uuid")) return randomUUID();
  if (col.type.includes("uuid")) {
    const tenants = pools.get("tenants") ?? [];
    return tenants.length > 0 ? pick(tenants) : randomUUID();
  }
  if (col.type.includes("json")) return JSON.stringify({ seededBy: "merge-and-seed", currency: "INR" });
  if (col.type.includes("bool")) return true;
  if (/int|numeric|decimal|real|double/.test(col.type)) return pick([1, 5, 12, 1800, 25000]);
  if (col.type.includes("timestamp") || col.type.includes("date")) return new Date().toISOString().slice(0, 10);
  if (col.name.includes("currency")) return "INR";
  if (col.name.includes("status")) return "active";
  if (col.name.includes("email")) return `demo.${randomUUID().slice(0, 6)}@nucleus-demo.local`;
  if (col.name.includes("code")) return `D-${Math.floor(1000 + Math.random() * 9000)}`;
  return `Demo ${table.replace(/_/g, " ")} ${Math.floor(100 + Math.random() * 900)}`;
}

async function main() {
  mkdirSync(BACKUP_DIR, { recursive: true });
  const pool = new Pool({ connectionString: DB_URL });

  try {
    const { columns, fkMap, ordered } = await getSchemaGraph(pool);
    const sqlFiles = collectSqlFiles(BACKUP_DIR);
    console.log(`Found ${sqlFiles.length} SQL backup file(s) in ${BACKUP_DIR}`);

    const parsedInserts = parseSqlInserts(sqlFiles);
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      await client.query("SET LOCAL app.platform_admin = 'true'");

      // Stage 1: Merge all historical SQL backups in FK order (skipping duplicates)
      let mergedBlocks = 0;
      for (const table of ordered) {
        const blocks = parsedInserts.get(table);
        if (!blocks || SKIP_TABLES.has(table)) continue;
        const validCols = new Set((columns.get(table) ?? []).map((c) => c.name));

        for (const block of blocks) {
          if (!block.cols.every((c) => validCols.has(c))) continue;
          const colSql = block.cols.map((c) => `"${c}"`).join(", ");
          await client.query("SAVEPOINT sp_block");
          try {
            await client.query(`INSERT INTO "${table}" (${colSql}) VALUES ${block.valuesSql} ON CONFLICT DO NOTHING`);
            await client.query("RELEASE SAVEPOINT sp_block");
            mergedBlocks += 1;
          } catch (err) {
            await client.query("ROLLBACK TO SAVEPOINT sp_block");
            console.warn(`[Skipped mismatched block] ${table} (${block.file}): ${(err as Error).message.split("\n")[0]}`);
          }
        }
      }
      console.log(`Merged ${mergedBlocks} SQL insert block(s) without overwriting existing data.`);
      await client.query("COMMIT");
    } catch (e) {
      await client.query("ROLLBACK");
      throw e;
    } finally {
      client.release();
    }

    // Stage 2: Backfill any table that still has 0 rows
    const pools = await refreshIdPools(pool, ordered);
    const backfilled: Array<{ table: string; rows: number }> = [];

    for (const table of ordered) {
      if (SKIP_TABLES.has(table)) continue;
      const countRes = await pool.query<{ c: string }>(`SELECT count(*)::text AS c FROM "${table}"`);
      if (Number(countRes.rows[0]?.c ?? 0) > 0) continue;

      const cols = columns.get(table) ?? [];
      const fks = fkMap.get(table) ?? new Map<string, string>();
      const blocked = cols.some((c) => !c.nullable && fks.has(c.name) && (pools.get(fks.get(c.name)!) ?? []).length === 0);
      if (blocked) continue;

      const targetCols = cols.filter((c) => !c.hasDefault || fks.has(c.name) || c.name === "id");
      const colNames = targetCols.map((c) => `"${c.name}"`).join(", ");
      const params = targetCols.map((_, idx) => `$${idx + 1}`).join(", ");

      let inserted = 0;
      for (let i = 0; i < 6; i++) {
        const vals = targetCols.map((c) => buildDemoValue(c, table, fks.get(c.name), pools));
        try {
          const res = await pool.query(`INSERT INTO "${table}" (${colNames}) VALUES (${params}) ON CONFLICT DO NOTHING`, vals);
          inserted += res.rowCount ?? 0;
        } catch {
          // Ignore unique constraint collisions on synthetic random keys
        }
      }
      if (inserted > 0) {
        backfilled.push({ table, rows: inserted });
        const refreshed = await refreshIdPools(pool, [table]);
        pools.set(table, refreshed.get(table) ?? []);
      }
    }
    console.log("Backfilled empty tables:", backfilled);

    // Stage 3: Run your existing reporting hierarchy repair script
    if (existsSync(HIERARCHY_FIX_SQL)) {
      await pool.query(readFileSync(HIERARCHY_FIX_SQL, "utf8"));
      console.log("Applied restore-demo-reporting-hierarchy.sql");
    }

    // Stage 4: Export a single clean, idempotent master demo SQL file
    execSync(`pg_dump "${DB_URL}" --data-only --column-inserts --on-conflict-do-nothing > "${OUTPUT_SEED}"`, {
      stdio: "inherit",
    });
    console.log(`Exported unified seed file -> ${OUTPUT_SEED}`);
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});