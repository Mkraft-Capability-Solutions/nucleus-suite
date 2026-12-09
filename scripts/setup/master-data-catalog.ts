/**
 * Read-only: classifies every public table (src/server/setup/table-catalog.ts) from information_schema and prints the
 * table list section of docs/architecture/lld/NEW_MASTER-DATA-CATALOG.md as Markdown.
 *   npx tsx scripts/setup/master-data-catalog.ts > /tmp/catalog-tables.md
 */
import { classifyTable, TABLE_CLASSES, type TableClass } from "../../src/server/setup/table-catalog";
import { migrationUrl, openPool } from "./shared";

async function main(): Promise<void> {
  const pool = openPool(migrationUrl(), true, 1);
  try {
    const tables = (await pool.query<{ table_name: string; has_tenant: boolean }>(`select t.table_name,
        exists(select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'tenant_id') has_tenant
        from information_schema.tables t where t.table_schema = 'public' and t.table_type = 'BASE TABLE' order by 1`)).rows;
    const groups = new Map<TableClass, string[]>(TABLE_CLASSES.map((c) => [c, []]));
    for (const t of tables) groups.get(classifyTable(t.table_name, t.has_tenant))?.push(`${t.table_name}${t.has_tenant ? "" : " (no tenant_id)"}`);
    console.info(`Total: ${tables.length} tables; ${tables.filter((t) => !t.has_tenant).length} without tenant_id.\n`);
    console.info("| Class | Count |\n| --- | ---: |");
    for (const c of TABLE_CLASSES) console.info(`| ${c} | ${groups.get(c)?.length ?? 0} |`);
    for (const c of TABLE_CLASSES) console.info(`\n### ${c}\n\n${(groups.get(c) ?? []).map((n) => `\`${n}\``).join(", ")}`);
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
