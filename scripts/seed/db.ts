/**
 * Shared database helpers of the sheet-driven seed steps: transaction wrapper (a dry run executes everything and rolls back, so the
 * reported counts are exactly what an apply would write), natural-code upserts and placeholder adoption.
 * Every row id is derived from its natural key (volumeId), so re-runs update in place and never duplicate.
 */
import type { Pool, PoolClient } from "pg";
import { volumeId } from "../demo/volume/core";

export type Counter = Record<string, { inserted: number; updated: number }>;
export type Env = { pool: Pool; tenantId: string; apply: boolean; today: string; timezone: string; log: (m: string) => void; counts: Counter; /** When set, every step runs inside this one open transaction (the dry run rolls it back at the end). */ client?: PoolClient };

export function bump(env: Env, table: string, kind: "inserted" | "updated", n = 1): void {
  if (!n) return;
  const c = (env.counts[table] ??= { inserted: 0, updated: 0 });
  c[kind] += n;
}

/** One transaction with the tenant context set; commits only on apply (dry run rolls back after doing the work). */
export async function tx<R>(env: Env, work: (db: PoolClient) => Promise<R>): Promise<R> {
  if (env.client) return work(env.client);
  const client = await env.pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)", [env.tenantId]);
    const value = await work(client);
    await client.query(env.apply ? "commit" : "rollback");
    return value;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export const rowId = (env: Env, table: string, code: string): string => volumeId(env.tenantId, `sheet:${table}`, code);
const q = (name: string) => `"${name}"`;

/**
 * Rewrites generic placeholder rows (attributes.demo = true, code not wanted) in place to the wanted codes that do not exist yet,
 * in creation order. Rows other tables reference keep their id.
 */
export async function adoptPlaceholders(db: PoolClient, env: Env, table: string, wanted: readonly string[], softDeleteLeftover = false): Promise<void> {
  const rows = (await db.query<{ id: string; code: string | null; demo: boolean }>(
    `select id::text, attributes->>'code' code, coalesce(attributes->>'demo', 'false') = 'true' demo from ${q(table)} where tenant_id::text = $1 order by created_at, id`, [env.tenantId])).rows;
  const have = new Set(rows.map((r) => r.code));
  const wantedSet = new Set(wanted);
  const free = rows.filter((r) => r.demo && !wantedSet.has(r.code ?? ""));
  const missing = wanted.filter((c) => !have.has(c));
  for (let i = 0; i < Math.min(free.length, missing.length); i += 1) {
    const r = await db.query(`update ${q(table)} set attributes = attributes || jsonb_build_object('code', $2::text, 'demo', false), updated_at = now() where id = $1::uuid`, [free[i]!.id, missing[i]]);
    bump(env, table, "updated", r.rowCount ?? 0);
  }
  // Placeholders with no wanted code left stay (other rows may reference them) but are hidden by a soft delete, never removed.
  if (softDeleteLeftover) for (const left of free.slice(missing.length)) {
    const r = await db.query(`update ${q(table)} set deleted_at = now(), updated_at = now() where id = $1::uuid and deleted_at is null`, [left.id]);
    bump(env, table, "updated", r.rowCount ?? 0);
  }
}

/** Insert or update-in-place by attributes.code (plus typed columns). Returns the row id. */
export async function upsertAttr(db: PoolClient, env: Env, table: string, code: string, attrs: Record<string, unknown>, cols: Record<string, unknown> = {}, tenantAsText = false): Promise<string> {
  const names = Object.keys(cols);
  const json = JSON.stringify(attrs);
  const found = (await db.query<{ id: string }>(`select id::text from ${q(table)} where tenant_id::text = $1 and attributes->>'code' = $2 order by created_at limit 1`, [env.tenantId, code])).rows[0];
  if (found) {
    const sets = ["attributes = attributes || $2::jsonb", ...names.map((n, i) => `${q(n)} = $${3 + i}`)];
    const diff = ["(attributes || $2::jsonb) is distinct from attributes", ...names.map((n, i) => `${q(n)} is distinct from $${3 + i}`)].join(" or ");
    const r = await db.query(`update ${q(table)} set ${sets.join(", ")}, updated_at = now() where id = $1::uuid and (${diff})`, [found.id, json, ...names.map((n) => cols[n])]);
    bump(env, table, "updated", r.rowCount ?? 0);
    return found.id;
  }
  const id = rowId(env, table, code);
  const r = await db.query(
    `insert into ${q(table)} (id, tenant_id, attributes${names.map((n) => `, ${q(n)}`).join("")}) values ($1::uuid, ${tenantAsText ? "$2::text" : "$2::uuid"}, $3::jsonb${names.map((_, i) => `, $${4 + i}`).join("")}) on conflict do nothing`,
    [id, env.tenantId, json, ...names.map((n) => cols[n])]);
  bump(env, table, "inserted", r.rowCount ?? 0);
  return id;
}

/** Id of a row by attributes.code, or null. */
export async function idByCode(db: PoolClient, env: Env, table: string, code: string): Promise<string | null> {
  return (await db.query<{ id: string }>(`select id::text from ${q(table)} where tenant_id::text = $1 and attributes->>'code' = $2 limit 1`, [env.tenantId, code])).rows[0]?.id ?? null;
}

/** Runs all steps in ONE transaction: a dry run executes everything and rolls back, so its counts are exactly what an apply writes. */
export async function inOneTx<R>(env: Env, work: () => Promise<R>): Promise<R> {
  const client = await env.pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)", [env.tenantId]);
    env.client = client;
    const value = await work();
    await client.query(env.apply ? "commit" : "rollback");
    return value;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    env.client = undefined;
    client.release();
  }
}

/** One row of a batched upsert: natural code, attributes (merged into the stored attributes) and typed columns. */
export type Item = { code: string; attrs: Record<string, unknown>; cols?: Record<string, unknown> };

/**
 * Batched insert-or-update by attributes.code: ONE select for the existing rows, ONE update (unnest over jsonb_populate_record, only rows that
 * differ) and ONE multi-row insert, whatever the number of rows. Returns code -> id. Columns are typed by the table itself.
 */
export async function upsertMany(db: PoolClient, env: Env, table: string, items: readonly Item[], tenantAsText = false): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  const unique = new Map<string, Item>();
  for (const it of items) unique.set(it.code, it);
  if (!unique.size) return ids;
  const list = [...unique.values()];
  const names = [...new Set(list.flatMap((i) => Object.keys(i.cols ?? {})))];
  const existing = (await db.query<{ id: string; code: string }>(
    `select distinct on (attributes->>'code') id::text, attributes->>'code' code from ${q(table)} where tenant_id::text = $1 and attributes->>'code' = any($2::text[]) order by attributes->>'code', created_at`, [env.tenantId, list.map((i) => i.code)])).rows;
  const have = new Map(existing.map((r) => [r.code, r.id]));
  const payload = (i: Item, id: string) => ({ id, a: i.attrs, c: Object.fromEntries(names.map((n) => [n, i.cols?.[n] ?? null])) });
  const upd = list.filter((i) => have.has(i.code)).map((i) => payload(i, have.get(i.code)!));
  const ins = list.filter((i) => !have.has(i.code)).map((i) => payload(i, rowId(env, table, i.code)));
  for (const i of list) ids.set(i.code, have.get(i.code) ?? rowId(env, table, i.code));
  const src = `select j.id, j.a, jsonb_populate_record(null::${q(table)}, j.c) r from jsonb_to_recordset($2::jsonb) j(id uuid, a jsonb, c jsonb)`;
  if (upd.length) {
    const diff = ["(x.attributes || v.a) is distinct from x.attributes", ...names.map((n) => `x.${q(n)} is distinct from (v.r).${q(n)}`)].join(" or ");
    const r = await db.query(`update ${q(table)} x set attributes = x.attributes || v.a${names.map((n) => `, ${q(n)} = (v.r).${q(n)}`).join("")}, updated_at = now() from (${src}) v where x.id = v.id and x.tenant_id::text = $1 and (${diff})`, [env.tenantId, JSON.stringify(upd)]);
    bump(env, table, "updated", r.rowCount ?? 0);
  }
  if (ins.length) {
    const r = await db.query(`insert into ${q(table)} (id, tenant_id, attributes${names.map((n) => `, ${q(n)}`).join("")}) select v.id, $1::${tenantAsText ? "text" : "uuid"}, v.a${names.map((n) => `, (v.r).${q(n)}`).join("")} from (${src}) v on conflict do nothing`, [env.tenantId, JSON.stringify(ins)]);
    bump(env, table, "inserted", r.rowCount ?? 0);
  }
  return ids;
}

/**
 * Rewrites an existing generic row that has the same NAME as a wanted row to the wanted code, in place (same id, so everything that references it keeps working).
 * Rows already written by the sheet (attributes.source = seed_sheet) and rows that already carry a wanted code are left alone.
 */
export async function adoptByName(db: PoolClient, env: Env, table: string, wanted: ReadonlyArray<{ code: string; name: string }>): Promise<void> {
  const r = await db.query(
    `update ${q(table)} x set attributes = x.attributes || jsonb_build_object('code', w.code), updated_at = now()
     from jsonb_to_recordset($2::jsonb) w(code text, name text)
     where x.tenant_id::text = $1 and lower(x.attributes->>'name') = lower(w.name) and x.attributes->>'code' <> w.code and coalesce(x.attributes->>'source', '') <> 'seed_sheet'
       and not exists (select 1 from ${q(table)} y where y.tenant_id = x.tenant_id and y.attributes->>'code' = w.code)
       and not exists (select 1 from ${q(table)} z where z.tenant_id = x.tenant_id and lower(z.attributes->>'name') = lower(w.name) and z.attributes->>'code' = w.code)`, [env.tenantId, JSON.stringify(wanted)]);
  bump(env, table, "updated", r.rowCount ?? 0);
}
