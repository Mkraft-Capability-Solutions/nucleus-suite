import { type Db, exec, ident, one } from "../demo-data/db";
import { MASTER_TABLE_ORDER, type MasterPlan, type PlanRow, type Ref } from "./plan";

export type TableOutcome = { table: string; planned: number; existing: number; inserted: number };
export type MasterResult = { tenantId: string; write: boolean; tables: TableOutcome[] };

/** Tables whose natural key is a typed column rather than `attributes->>'code'`. */
const TYPED_KEY: Readonly<Record<string, string>> = { currencies: "alpha_code", countries: "iso_code" };

async function resolve(db: Db, tenantId: string, ref: Ref): Promise<string> {
  let row: { id: string } | undefined;
  if (ref.kind === "country") {
    row = await one(db, `select id::text from countries where iso_code = $1`, [ref.country]);
  } else if (ref.kind === "pack") {
    row = await one(db, `select p.id::text from statutory_rule_packs p join countries c on c.id = p.country_id where c.iso_code = $1 or c.name = (select name from countries where iso_code = $1)
      order by (p.attributes->>'code' = $2) desc, p.created_at limit 1`, [ref.country, ref.code]);
  } else if (ref.kind === "jurisdiction") {
    row = await one(db, `select id::text from jurisdictions where code = $1 and kind = 'country' order by created_at limit 1`, [ref.country]);
  } else if (ref.table === "legal_entities") {
    row = await one(db, `select id::text from legal_entities where tenant_id = $1 and code = $2`, [tenantId, ref.code]);
  } else if (ref.table === "statutory_rule_packs" || ref.table === "statutory_forms" || ref.table === "integration_catalog") {
    row = await one(db, `select id::text from ${ident(ref.table)} where attributes->>'code' = $1 order by created_at limit 1`, [ref.code]);
  } else {
    row = await one(db, `select id::text from ${ident(ref.table)} where tenant_id = $1 and attributes->>'code' = $2 order by created_at limit 1`, [tenantId, ref.code]);
  }
  if (!row) throw new Error(`Master data reference not found: ${ref.kind === "row" ? `${ref.table}:${ref.code}` : `${ref.kind}:${ref.country}`}`);
  return row.id;
}

/** Whether the row already exists (by natural key). Read-only. */
export async function exists(db: Db, tenantId: string, row: PlanRow): Promise<boolean> {
  const key = TYPED_KEY[row.table];
  let found: unknown;
  if (key) found = await one(db, `select 1 from ${ident(row.table)} where ${ident(key)} = $1`, [row.code]);
  else if (row.table === "jurisdictions") found = await one(db, `select 1 from jurisdictions where code = $1 and kind = 'country'`, [row.code]);
  else if (row.table === "statutory_rule_packs") found = await one(db, `select 1 from statutory_rule_packs p join countries c on c.id = p.country_id where c.iso_code = $1 or c.name = (select name from countries where iso_code = $1) or p.attributes->>'code' = $2`, [(row.refs.country_id as { country?: string } | undefined)?.country ?? "", row.code]);
  else if (row.table === "legal_entities") found = await one(db, `select 1 from legal_entities where tenant_id = $1 and code = $2`, [tenantId, row.code]);
  else if (row.table === "tenant_settings") found = await one(db, `select 1 from tenant_settings where tenant_id = $1`, [tenantId]);
  else if (row.scope === "global") found = await one(db, `select 1 from ${ident(row.table)} where attributes->>'code' = $1`, [row.code]);
  else found = await one(db, `select 1 from ${ident(row.table)} where tenant_id = $1 and attributes->>'code' = $2`, [tenantId, row.code]);
  return Boolean(found);
}

async function insert(db: Db, tenantId: string, row: PlanRow): Promise<number> {
  const refs: Record<string, string> = {};
  for (const [column, ref] of Object.entries(row.refs)) refs[column] = await resolve(db, tenantId, ref);
  const c = row.columns ?? {};
  switch (row.table) {
    case "currencies":
      return exec(db, `insert into currencies (alpha_code, name, minor_units) values ($1, $2, $3) on conflict (alpha_code) do nothing`, [c.alpha_code, c.name, c.minor_units]);
    case "countries":
      return exec(db, `insert into countries (iso_code, name, default_currency_code, default_timezone) values ($1, $2, $3, $4) on conflict (iso_code) do nothing`, [c.iso_code, c.name, c.default_currency_code, c.default_timezone]);
    case "jurisdictions":
      return exec(db, `insert into jurisdictions (country_id, code, name, kind) values ($1, $2, $3, $4) on conflict (country_id, code) do nothing`, [refs.country_id, c.code, c.name, c.kind]);
    case "legal_entities": {
      const isRoot = c.root_code === c.code;
      const rootId = isRoot ? null : await resolve(db, tenantId, { kind: "row", table: "legal_entities", code: String(c.root_code) });
      return exec(db, `with n as (select gen_random_uuid() id)
        insert into legal_entities (id, tenant_id, jurisdiction_id, code, legal_name, currency_code, entity_kind, parent_legal_entity_id, root_group_id, attributes)
        select n.id, $1, $2, $3, $4, $5, $6, $7, coalesce($8::uuid, n.id), $9 from n on conflict (tenant_id, code) do nothing`,
        [tenantId, refs.jurisdiction_id, c.code, c.legal_name, c.currency_code, c.entity_kind, refs.parent_legal_entity_id ?? null, rootId, JSON.stringify(row.attributes)]);
    }
    case "tenant_settings":
      return exec(db, `insert into tenant_settings (tenant_id, locale, timezone, currency, settings) values ($1, $2, $3, $4, $5) on conflict (tenant_id) do nothing`,
        [tenantId, c.locale, c.timezone, c.currency, JSON.stringify(c.settings)]);
    default: {
      const columns = [...(row.scope === "tenant" ? ["tenant_id"] : []), "attributes", ...Object.keys(refs)];
      const values = [...(row.scope === "tenant" ? [tenantId] : []), JSON.stringify(row.attributes), ...Object.values(refs)];
      return exec(db, `insert into ${ident(row.table)} (${columns.map(ident).join(", ")}) values (${values.map((_, i) => `$${i + 1}`).join(", ")})`, values);
    }
  }
}

/**
 * Applies the plan idempotently: a row whose natural key exists is left untouched (never updated or deleted).
 * With `write: false` it only runs the existence checks (read-only) and reports what would be inserted.
 * The caller owns the transaction and sets the tenant context first.
 */
export async function applyMasterPlan(db: Db, tenantId: string, plan: MasterPlan, write: boolean): Promise<MasterResult> {
  const outcomes = new Map<string, TableOutcome>();
  for (const row of plan.rows) {
    const outcome = outcomes.get(row.table) ?? { table: row.table, planned: 0, existing: 0, inserted: 0 };
    outcomes.set(row.table, outcome);
    outcome.planned++;
    if (await exists(db, tenantId, row)) { outcome.existing++; continue; }
    if (write) outcome.inserted += await insert(db, tenantId, row);
  }
  const order = MASTER_TABLE_ORDER as readonly string[];
  return { tenantId, write, tables: [...outcomes.values()].sort((a, b) => order.indexOf(a.table) - order.indexOf(b.table)) };
}

/** A tenant needs master data when it has no active legal entity. */
export async function tenantNeedsMaster(db: Db, tenantId: string): Promise<boolean> {
  return !(await one(db, `select 1 from legal_entities where tenant_id = $1 limit 1`, [tenantId]));
}
