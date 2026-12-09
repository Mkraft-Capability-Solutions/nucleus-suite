import type { Catalog, TableInfo } from "./catalog";
import { type Db, exec, ident, rows, savepoint } from "./db";
import { classify, deleteOrder, type ForeignKey } from "./fk-order";
import type { DemoScope } from "./options";
import { DEMO_SOURCE } from "./tags";

export type CleanMode = "demo" | "transactional";
export type CleanResult = { deleted: Map<string, number>; nullified: Map<string, number>; warnings: string[]; errors: string[]; sequencesReset: string[] };

const MARK = "_demo_data_mark";
/** Append-only tables (row trigger forbids delete): their rows, and the rows they reference, are kept. */
const APPEND_ONLY = ["employment_movement_logs"] as const;
/** Delete passes before a table that keeps failing on a foreign key is reported. */
const MAX_PASSES = 6;

const keyExpr = (info: TableInfo, alias: string) =>
  info.primaryKey.length ? `row(${info.primaryKey.map((c) => `${alias}.${ident(c)}`).join(", ")})::text` : `${alias}.ctid::text`;

const tagged = (info: TableInfo, alias: string) =>
  info.tagColumn ? `(${alias}.${ident(info.tagColumn)}->>'source' = '${DEMO_SOURCE}' and ${alias}.${ident(info.tagColumn)} ? 'demoBatch')` : "false";

async function mark(db: Db, info: TableInfo, where: string, values: unknown[]): Promise<number> {
  return exec(db, `insert into ${MARK} (tbl, k) select '${info.name}', ${keyExpr(info, "t")} from ${ident(info.name)} t where ${where} on conflict do nothing`, values);
}

/**
 * Marks every row the clean removes for one tenant, closes the set over the FK graph (children of a removed row are
 * removed; nullable references from kept rows are cleared), then deletes children before parents in one transaction.
 * The caller owns the transaction (commit, or roll back for a dry run).
 */
export async function cleanTenant(db: Db, catalog: Catalog, tenantId: string, mode: CleanMode, scope: DemoScope): Promise<CleanResult> {
  const result: CleanResult = { deleted: new Map(), nullified: new Map(), warnings: [], errors: [], sequencesReset: [] };
  await db.query(`create temp table if not exists ${MARK} (tbl text not null, k text not null, primary key (tbl, k)) on commit drop`);
  await db.query(`truncate ${MARK}`);
  const personaFilter = `not exists (select 1 from memberships m where m.tenant_id = t.tenant_id and m.employee_id = t.id)`;
  const entityId = scope.kind === "legal_entity" ? scope.legalEntityId : null;
  // Narrow cleans keep other people's records: an optional reference (approver, reviewer) is cleared, not cascaded.
  const preferNull = mode === "demo" || entityId !== null;

  for (const info of catalog.tables.values()) {
    if (!info.hasTenant) continue;
    const kind = classify(info.name);
    if (kind === "never") continue;
    const base = `t.tenant_id = $1`;
    const demoOnly = mode === "demo" ? ` and ${tagged(info, "t")}` : "";
    if (mode === "demo" && !info.tagColumn) continue;
    if (entityId) {
      if (info.name === "employees") await mark(db, info, `${base} and t.legal_entity_id = $2 and ${personaFilter}${demoOnly}`, [tenantId, entityId]);
      else if (kind === "transactional") {
        const col = ["legal_entity_id", "company_id"].find((c) => info.columns.has(c));
        if (col) await mark(db, info, `${base} and t.${ident(col)} = $2${demoOnly}`, [tenantId, entityId]);
      }
      continue;
    }
    if (info.name === "employees") await mark(db, info, `${base} and ${personaFilter}${demoOnly}`, [tenantId]);
    else if (mode === "demo" || kind === "transactional") await mark(db, info, `${base}${demoOnly}`, [tenantId]);
  }

  await closeOverForeignKeys(db, catalog, result, preferNull);
  if (mode === "transactional" && !entityId) {
    const people = catalog.tables.get("people");
    if (people) {
      await mark(db, people, `t.tenant_id = $1 and not exists (select 1 from employees e where e.tenant_id = t.tenant_id and e.person_id = t.id
        and not exists (select 1 from ${MARK} m where m.tbl = 'employees' and m.k = row(e.id)::text))`, [tenantId]);
      await closeOverForeignKeys(db, catalog, result, preferNull);
    }
  }
  await keepAppendOnly(db, catalog, result);
  await nullifyReferences(db, catalog, result);
  await deleteMarked(db, catalog, result);
  if (mode === "transactional") await resetSequences(db, catalog, result);
  return result;
}

const joinOn = (fk: ForeignKey) => fk.childColumns.map((c, i) => `c.${ident(c)} = p.${ident(fk.parentColumns[i]!)}`).join(" and ");

async function closeOverForeignKeys(db: Db, catalog: Catalog, result: CleanResult, preferNull: boolean): Promise<void> {
  // Only edges whose parent gained marks in the previous pass are re-evaluated.
  let changed = new Set((await rows<{ tbl: string }>(db, `select distinct tbl from ${MARK}`)).map((r) => r.tbl));
  for (let pass = 0; pass < 50 && changed.size; pass += 1) {
    const next = new Set<string>();
    for (const fk of catalog.fks) {
      if (!changed.has(fk.parent) || fk.onDelete === "n") continue;
      const child = catalog.tables.get(fk.child); const parent = catalog.tables.get(fk.parent);
      if (!child || !parent) continue;
      const kind = classify(fk.child);
      if (kind === "never") continue;
      // Kept rows (master data, sign-in personas) lose a nullable reference instead of being deleted.
      const persona = fk.child === "employees" ? ` and not exists (select 1 from memberships mm where mm.tenant_id = c.tenant_id and mm.employee_id = c.id)` : "";
      if ((kind === "master" || fk.child === "employees") && fk.nullable && fk.onDelete !== "c") continue;
      if (fk.child === fk.parent && fk.nullable) continue;
      if (preferNull && fk.nullable && fk.onDelete !== "c" && !fk.childColumns.includes("employee_id")) continue;
      const n = await exec(db, `insert into ${MARK} (tbl, k)
        select distinct '${child.name}', ${keyExpr(child, "c")} from ${ident(child.name)} c join ${ident(parent.name)} p on ${joinOn(fk)}
          join ${MARK} m on m.tbl = '${parent.name}' and m.k = ${keyExpr(parent, "p")}
         where true${persona} on conflict do nothing`);
      if (n && kind === "master") result.warnings.push(`${n} ${child.name} rows removed with their parent (${fk.name} is not nullable).`);
      if (n) next.add(child.name);
    }
    changed = next;
  }
}

/** Unmarks append-only rows and every parent row they reference through a non-nullable key (transitively). */
async function keepAppendOnly(db: Db, catalog: Catalog, result: CleanResult): Promise<void> {
  let kept = new Set<string>();
  for (const table of APPEND_ONLY) {
    const n = await exec(db, `delete from ${MARK} where tbl = $1`, [table]);
    if (n) { kept.add(table); result.warnings.push(`${n} ${table} rows kept: the table is append-only.`); }
  }
  for (let pass = 0; pass < 20 && kept.size; pass += 1) {
    const next = new Set<string>();
    for (const fk of catalog.fks) {
      if (!kept.has(fk.child) || fk.child === fk.parent) continue;
      const child = catalog.tables.get(fk.child); const parent = catalog.tables.get(fk.parent);
      if (!child || !parent) continue;
      const n = await exec(db, `delete from ${MARK} m using ${ident(parent.name)} p, ${ident(child.name)} c
        where m.tbl = '${parent.name}' and m.k = ${keyExpr(parent, "p")} and ${joinOn(fk)}
          and not exists (select 1 from ${MARK} x where x.tbl = '${child.name}' and x.k = ${keyExpr(child, "c")})`);
      if (n) { next.add(parent.name); result.warnings.push(`${n} ${parent.name} rows kept: referenced by retained ${child.name} rows.`); }
    }
    kept = next;
  }
}

async function nullifyReferences(db: Db, catalog: Catalog, result: CleanResult): Promise<void> {
  const markedTables = new Set((await rows<{ tbl: string }>(db, `select distinct tbl from ${MARK}`)).map((r) => r.tbl));
  for (const fk of catalog.fks) {
    // ON DELETE SET NULL on a multi-column key with tenant_id would null tenant_id too: clear the other columns first.
    const tenantKeyed = fk.onDelete === "n" && fk.childColumns.includes("tenant_id");
    if (!markedTables.has(fk.parent) || !fk.nullable || fk.onDelete === "c" || (fk.onDelete === "n" && !tenantKeyed)) continue;
    const child = catalog.tables.get(fk.child); const parent = catalog.tables.get(fk.parent);
    if (!child || !parent || classify(fk.child) === "never") continue;
    const cols = fk.childColumns.filter((c) => c !== "tenant_id");
    if (!cols.length || (!child.primaryKey.length && markedTables.has(child.name))) continue;
    const n = await exec(db, `update ${ident(child.name)} c set ${cols.map((col) => `${ident(col)} = null`).join(", ")}
      from ${ident(parent.name)} p join ${MARK} m on m.tbl = '${parent.name}' and m.k = ${keyExpr(parent, "p")}
     where ${joinOn(fk)}`);
    if (n) result.nullified.set(child.name, (result.nullified.get(child.name) ?? 0) + n);
  }
}

async function deleteMarked(db: Db, catalog: Catalog, result: CleanResult): Promise<void> {
  const counts = await rows<{ tbl: string; n: number }>(db, `select tbl, count(*)::int n from ${MARK} group by tbl`);
  let pending = deleteOrder(counts.map((c) => c.tbl), catalog.fks);
  for (let pass = 0; pass < MAX_PASSES && pending.length; pass += 1) {
    const failed: string[] = [];
    for (const [index, table] of pending.entries()) {
      const info = catalog.tables.get(table)!;
      const outcome = await savepoint(db, `dd_${pass}_${index}`, () =>
        exec(db, `delete from ${ident(table)} t using ${MARK} m where m.tbl = '${table}' and m.k = ${keyExpr(info, "t")}`));
      if (!outcome.error) { result.deleted.set(table, (result.deleted.get(table) ?? 0) + outcome.value); continue; }
      failed.push(table);
      if (pass === MAX_PASSES - 1) result.errors.push(`${table}: ${outcome.error.message}`);
    }
    pending = failed;
  }
}

/** Restarts sequences owned by columns of tables that are now empty in every tenant (numbering is global per table). */
async function resetSequences(db: Db, catalog: Catalog, result: CleanResult): Promise<void> {
  const owned = await rows<{ seq: string; tbl: string }>(db, `
    select s.relname seq, t.relname tbl from pg_class s join pg_depend d on d.objid = s.oid and d.deptype in ('a', 'i')
      join pg_class t on t.oid = d.refobjid join pg_namespace n on n.oid = s.relnamespace
     where s.relkind = 'S' and n.nspname = 'public'`);
  for (const { seq, tbl } of owned) {
    if (!result.deleted.has(tbl) || !catalog.tables.has(tbl)) continue;
    const left = await rows<{ n: number }>(db, `select count(*)::int n from ${ident(tbl)}`);
    if (left[0]?.n === 0) { await db.query(`alter sequence ${ident(seq)} restart with 1`); result.sequencesReset.push(seq); }
  }
}
