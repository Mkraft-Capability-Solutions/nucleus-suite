import { type Db, rows } from "./db";
import type { ForeignKey } from "./fk-order";

export type TableInfo = {
  name: string;
  hasTenant: boolean;
  primaryKey: string[];
  /** jsonb column used for the demo batch tag, when the table has one. */
  tagColumn: "attributes" | "metadata" | null;
  hasCreatedAt: boolean;
  columns: Set<string>;
};
export type Catalog = { tables: Map<string, TableInfo>; fks: ForeignKey[] };

/** Reads the public schema: tables, primary keys, tag columns and every foreign key from pg_constraint. */
export async function loadCatalog(db: Db): Promise<Catalog> {
  const columns = await rows<{ table_name: string; column_name: string; data_type: string }>(db, `
    select c.table_name, c.column_name, c.data_type from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
     where c.table_schema = 'public'`);
  const pks = await rows<{ table_name: string; cols: string[] }>(db, `
    select cl.relname table_name, array_agg(a.attname order by k.ord)::text[] cols
      from pg_constraint con join pg_class cl on cl.oid = con.conrelid join pg_namespace n on n.oid = cl.relnamespace
      cross join lateral unnest(con.conkey) with ordinality k(attnum, ord)
      join pg_attribute a on a.attrelid = cl.oid and a.attnum = k.attnum
     where con.contype = 'p' and n.nspname = 'public' group by cl.relname`);
  const fkRows = await rows<{ name: string; child: string; parent: string; child_cols: string[]; parent_cols: string[]; nullable: boolean; deltype: string }>(db, `
    select con.conname name, c.relname child, p.relname parent,
           (select array_agg(a.attname order by k.ord)::text[] from unnest(con.conkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum) child_cols,
           (select array_agg(a.attname order by k.ord)::text[] from unnest(con.confkey) with ordinality k(attnum, ord) join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum) parent_cols,
           (select bool_and(not a.attnotnull) from unnest(con.conkey) k(attnum) join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
             where a.attname <> 'tenant_id') nullable,
           con.confdeltype::text deltype
      from pg_constraint con join pg_class c on c.oid = con.conrelid join pg_class p on p.oid = con.confrelid join pg_namespace n on n.oid = c.relnamespace
     where con.contype = 'f' and n.nspname = 'public'`);
  const tables = new Map<string, TableInfo>();
  for (const col of columns) {
    let info = tables.get(col.table_name);
    if (!info) {
      info = { name: col.table_name, hasTenant: false, primaryKey: [], tagColumn: null, hasCreatedAt: false, columns: new Set() };
      tables.set(col.table_name, info);
    }
    info.columns.add(col.column_name);
    if (col.column_name === "tenant_id") info.hasTenant = true;
    if (col.column_name === "created_at") info.hasCreatedAt = true;
    if (col.data_type === "jsonb" && (col.column_name === "attributes" || (col.column_name === "metadata" && info.tagColumn === null))) info.tagColumn = col.column_name;
  }
  for (const pk of pks) { const info = tables.get(pk.table_name); if (info) info.primaryKey = pk.cols; }
  const fks: ForeignKey[] = fkRows.map((r) => ({ name: r.name, child: r.child, parent: r.parent, childColumns: r.child_cols, parentColumns: r.parent_cols, nullable: Boolean(r.nullable), onDelete: r.deltype }));
  return { tables, fks };
}
