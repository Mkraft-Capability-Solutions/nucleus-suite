/**
 * Volume phase, gaps: the last section before `finish`. It closes what the domain sections leave empty, driven by the
 * database catalogue (column types, foreign keys, CHECK value lists, lengths), never by per-table hand lists:
 *   1. a column that is NULL on every row of the company is filled on a share of the rows — foreign keys point at a real
 *      row of the same company, lifecycle stamps (revoked/voided/deleted/ended…) only on a small share, later than the
 *      row's creation;
 *   2. a table with no rows for the company (or whose rows cannot be updated, e.g. append-only logs) gets a few complete
 *      rows with every column set.
 * Secrets are never real: hashes are digests of the natural key, ciphertext columns carry a labelled digest.
 * Idempotent: only NULL columns are touched and inserted rows use deterministic ids; a second run finds nothing to do.
 */
import type { PoolClient } from "pg";
import { T, TU, type Ctx } from "./core";

type Col = { name: string; type: string; udt: string; nullable: boolean; hasDefault: boolean; maxLen: number | null; typmod: number; generated: boolean };
type Fk = { col: string; refTable: string; refCol: string; refTenant: boolean };
type Meta = { table: string; cols: Col[]; fks: Map<string, Fk>; enums: Map<string, string[]>; hasId: boolean; idType: string | null; tenantUuid: boolean };

/** Lifecycle stamps: set on a small share only (they change what the screens list as active). */
const LIFECYCLE = /^(revoked_at|deleted_at|voided_at|valid_to|effective_to|ended_at|returned_at|locked_at|lease_expires_at|superseded_at)$/;
/**
 * Access-control tables: a lifecycle stamp there withdraws a person's role or grant (tenant-context.ts ignores a
 * membership role with any revoked_at or a passed valid_to), so the filler never stamps them — a seeded "revoked in 20
 * days" left manager, asset-admin and finance-approver accounts with no permissions. Repair of rows already written:
 * scripts/admin/repair-member-role-grants.ts.
 */
export const ACCESS_TABLES: ReadonlySet<string> = new Set(["membership_roles", "resource_grants", "vp_location_grants"]);
const neverStamp = (table: string, column: string) => ACCESS_TABLES.has(table) && LIFECYCLE.test(column);
/**
 * Tables the generic filler must not write: random parent/child picks in goal_links closed loops in the OKR cascade
 * (the OKR tree then refuses with 422). Repair of rows already written: scripts/admin/archive-self-goal-links.ts.
 */
const NEVER_FILL: ReadonlySet<string> = new Set(["goal_links"]);
const ROWS_FOR_EMPTY = 4;
const SHARE_PCT = 60;
const LIFECYCLE_PCT = 8;
const MAX_PASSES = 6;

/**
 * Columns whose CHECK rules tie them to another column (or a format) the generic generator cannot see.
 * `k` is the per-column key, `row` the per-row key (shared by every column of one row), `base` the row's time.
 */
const OVERRIDES: Readonly<Record<string, (k: string, row: string, base: string) => string>> = {
  "custom_field_definitions.field_key": (k) => `'cf_' || substr(md5(${k}), 1, 8)`,
  "delegation_windows.delegator_membership_id": () => `(select x.id from memberships x where x.tenant_id::text = ${T} order by x.id limit 1)`,
  "delegation_windows.delegate_membership_id": () => `(select x.id from memberships x where x.tenant_id::text = ${T} order by x.id offset 1 limit 1)`,
  "delegation_windows.valid_from": (_k, _r, base) => `(${base})`,
  "delegation_windows.valid_to": (_k, _r, base) => `(${base} + interval '14 days')`,
  "compliance_alerts.status": () => `'ACKNOWLEDGED'`,
  "vp_gl_lines.debit_minor": (_k, row) => `case when abs(hashtext(${row})) % 2 = 0 then 1250000 else 0 end`,
  "vp_gl_lines.credit_minor": (_k, row) => `case when abs(hashtext(${row})) % 2 = 0 then 0 else 1250000 end`,
  "employee_flag_rules.alert_days": () => `15`,
  "employee_flag_rules.warning_days": () => `45`,
  "vp_gl_batches.debit_minor": () => `2500000`,
  "vp_gl_batches.credit_minor": () => `2500000`,
  "compliance_alerts.acknowledged_at": (_k, _r, base) => `(${base} + interval '1 day')`,
  "employees.visa_issue_date": (_k, _r, base) => `(${base})::date`,
  "employees.visa_expiry_date": (_k, _r, base) => `(${base} + interval '3 years')::date`,
  "resource_grants.valid_from": (_k, _r, base) => `(${base})`,
  "resource_grants.expires_at": (_k, _r, base) => `(${base} + interval '30 days')`,
  "tenant_domains.domain": (k) => `'c' || substr(md5(${T} || ${k}), 1, 10) || '.example.com'`,
  "member_preferences.preference_key": (k) => `'pref_' || substr(md5(${k}), 1, 8)`,
  "employee_documents.storage_key": (k) => `'group/' || md5('grp:' || ${k})::uuid || '/company/' || ${T} || '/employees/' || md5('emp:' || ${k})::uuid || '/' || md5('doc:' || ${k})::uuid`,
  "employee_documents.file_name": (k) => `'document-' || substr(md5(${k}), 1, 8) || '.pdf'`,
  "employee_documents.mime_type": () => `'application/pdf'`,
  "employees.visa_number_ciphertext": (k) => `convert_to('seed-ct:' || md5(${k}), 'UTF8')`,
};
/** Columns that must be set in the same statement (CHECK: both NULL or both set). */
const PAIRS: ReadonlyArray<readonly [string, string, string]> = [["employees", "visa_number_ciphertext", "visa_number_last4"]];

const TEXT_RULES: Array<[RegExp, (k: string) => string]> = [
  [/_hash$|blind_index/, (k) => `encode(sha256(convert_to('seed:' || ${k}, 'UTF8')), 'hex')`],
  [/ciphertext/, (k) => `'seed-ct:' || md5(${k})`],
  [/last4$/, (k) => `lpad((abs(hashtext(${k})) % 10000)::text, 4, '0')`],
  [/token|secret|lease_owner/, (k) => `'seed-' || substr(md5(${k}), 1, 16)`],
  [/currency/, () => `'INR'`],
  [/country/, () => `'IN'`],
  [/email/, (k) => `'user' || (abs(hashtext(${k})) % 1000) || '@example.com'`],
  [/url|uri|endpoint/, (k) => `'https://example.com/seed/' || substr(md5(${k}), 1, 8)`],
  [/error|redacted_error/, () => `'Upstream timed out; retried successfully'`],
  [/resolution/, () => `'Verified against source records and corrected'`],
  [/remarks|note|comment|reason|purpose|outcome|response/, () => `'Recorded during routine processing'`],
  [/brand/, (k) => `(array['Dell','Lenovo','HP','Apple'])[1 + abs(hashtext(${k})) % 4]`],
  [/model/, (k) => `(array['Latitude 7440','ThinkPad T14','EliteBook 840','MacBook Air'])[1 + abs(hashtext(${k})) % 4]`],
  [/serial|card_no|locker|enrol|number|ref$|key$|code$/, (k) => `upper(substr(md5(${k}), 1, 10))`],
  [/grade/, (k) => `'G' || (1 + abs(hashtext(${k})) % 8)`],
  [/location|plant/, (k) => `(array['Pune','Bengaluru','Chennai','Hyderabad'])[1 + abs(hashtext(${k})) % 4]`],
  [/department/, (k) => `(array['Engineering','Finance','Operations','People'])[1 + abs(hashtext(${k})) % 4]`],
  [/designation/, (k) => `(array['Associate','Senior Associate','Lead','Manager'])[1 + abs(hashtext(${k})) % 4]`],
  [/module/, () => `'people'`],
  [/period/, () => `to_char(current_date, 'YYYY-MM')`],
];

async function loadMeta(ctx: Ctx): Promise<Meta[]> {
  const cols = (await ctx.pool.query<{ table_name: string; column_name: string; data_type: string; udt_name: string; is_nullable: string; column_default: string | null; character_maximum_length: number | null; is_generated: string; identity: string; typmod: number }>(`
    select c.table_name, c.column_name, c.data_type, c.udt_name, c.is_nullable, c.column_default, c.character_maximum_length, c.is_generated, c.is_identity identity, a.atttypmod typmod
      from information_schema.columns c
      join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
      join pg_attribute a on a.attrelid = ('public.' || quote_ident(c.table_name))::regclass and a.attname = c.column_name
     where c.table_schema = 'public' order by c.table_name, c.ordinal_position`)).rows;
  const fks = (await ctx.pool.query<{ tbl: string; cols: string[]; ref: string; refcols: string[] }>(`
    select conrelid::regclass::text tbl, array(select attname::text from unnest(conkey) with ordinality k(n, o) join pg_attribute on attrelid = conrelid and attnum = k.n order by k.o) cols,
           confrelid::regclass::text ref, array(select attname::text from unnest(confkey) with ordinality k(n, o) join pg_attribute on attrelid = confrelid and attnum = k.n order by k.o) refcols
      from pg_constraint where contype = 'f' and connamespace = 'public'::regnamespace`)).rows;
  const checks = (await ctx.pool.query<{ tbl: string; def: string }>(`select conrelid::regclass::text tbl, pg_get_constraintdef(oid) def from pg_constraint where contype = 'c' and connamespace = 'public'::regnamespace`)).rows;
  const byTable = new Map<string, Meta>();
  for (const c of cols) {
    let m = byTable.get(c.table_name);
    if (!m) { m = { table: c.table_name, cols: [], fks: new Map(), enums: new Map(), hasId: false, idType: null, tenantUuid: false }; byTable.set(c.table_name, m); }
    m.cols.push({ name: c.column_name, type: c.data_type, udt: c.udt_name, nullable: c.is_nullable === "YES", hasDefault: c.column_default !== null || c.identity === "YES", maxLen: c.character_maximum_length, typmod: c.typmod, generated: c.is_generated === "ALWAYS" });
    if (c.column_name === "id") { m.hasId = true; m.idType = c.data_type; }
    if (c.column_name === "tenant_id") m.tenantUuid = c.data_type === "uuid";
  }
  for (const f of fks) {
    const m = byTable.get(f.tbl.replace(/^public\.|"/g, ""));
    if (!m) continue;
    const own = f.cols.filter((c) => c !== "tenant_id");
    if (own.length !== 1) continue;
    const idx = f.cols.indexOf(own[0]!);
    const refTable = f.ref.replace(/^public\.|"/g, "");
    m.fks.set(own[0]!, { col: own[0]!, refTable, refCol: f.refcols[idx]!, refTenant: (byTable.get(refTable)?.cols.some((c) => c.name === "tenant_id")) ?? cols.some((c) => c.table_name === refTable && c.column_name === "tenant_id") });
  }
  for (const k of checks) {
    const m = byTable.get(k.tbl.replace(/^public\.|"/g, ""));
    const hit = /\(+\s*"?(\w+)"?\s*(?:\)::text)?\s*=\s*ANY\s*\(+ARRAY\[(.+?)\]/.exec(k.def);
    if (!m || !hit) continue;
    const values = [...hit[2]!.matchAll(/'((?:[^']|'')*)'/g)].map((v) => v[1]!.replace(/''/g, "'"));
    if (values.length && !m.enums.has(hit[1]!)) m.enums.set(hit[1]!, values);
  }
  return [...byTable.values()].filter((m) => m.cols.some((c) => c.name === "tenant_id"));
}

const lit = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** SQL value for one column; `k` is a text key expression, `self` the row id expression on updates (excluded for self references). */
function valueSql(m: Meta, c: Col, k: string, base: string, self: string | null, row: string = k): string | null {
  const override = OVERRIDES[`${m.table}.${c.name}`];
  if (override) return override(k, row, base);
  const fk = m.fks.get(c.name);
  if (fk) {
    const tenant = fk.refTenant ? `and x.tenant_id::text = ${T}` : "";
    const notSelf = self && fk.refTable === m.table ? `and x."${fk.refCol}"::text <> ${self}` : "";
    return `(select x."${fk.refCol}" from "${fk.refTable}" x where x."${fk.refCol}" is not null ${tenant} ${notSelf} order by md5(x."${fk.refCol}"::text || ${k}) limit 1)`;
  }
  const options = m.enums.get(c.name);
  if (options) return `(array[${options.map(lit).join(",")}])[1 + abs(hashtext(${k})) % ${options.length}]`;
  const stamp = LIFECYCLE.test(c.name) ? `${base} + interval '20 days'` : `${base} + interval '1 day'`;
  switch (c.type) {
    case "uuid": return `md5('gap:' || ${k})::uuid`;
    case "boolean": return `(abs(hashtext(${k})) % 2 = 0)`;
    case "smallint": case "integer": case "bigint": return `(1 + abs(hashtext(${k})) % 9)`;
    case "numeric": case "double precision": case "real": return c.name.includes("rate") ? `1.0` : `round((1 + abs(hashtext(${k})) % 90000)::numeric / 10, 2)`;
    case "date": return `(${stamp})::date`;
    case "timestamp with time zone": case "timestamp without time zone": return `(${stamp})`;
    case "time without time zone": return `'09:30'::time`;
    case "interval": return `interval '1 hour'`;
    case "jsonb": case "json": return `jsonb_build_object('source', 'seed', 'key', ${k})`;
    case "inet": return `'10.20.0.' || (1 + abs(hashtext(${k})) % 250)`;
    case "bytea": return `decode(md5(${k}), 'hex')`;
    case "ARRAY": return c.udt === "_uuid" ? `array[md5('gap:' || ${k})::uuid]` : c.udt.startsWith("_int") ? `array[1]` : `array['seed']`;
    case "USER-DEFINED":
      if (c.udt === "vector") return c.typmod > 0 ? `array_fill(0.01::real, array[${c.typmod}])::vector` : null;
      return `(enum_range(null::"${c.udt}"))[1]`;
    case "text": case "character varying": case "character": {
      const rule = TEXT_RULES.find(([re]) => re.test(c.name));
      const v = rule ? rule[1](k) : `initcap(replace(${lit(c.name)}, '_', ' ')) || ' ' || (1 + abs(hashtext(${k})) % 97)`;
      return c.maxLen ? `left(${v}, ${c.maxLen})` : v;
    }
    default: return null;
  }
}

async function attempt(client: PoolClient, sql: string, params: unknown[]): Promise<number | string> {
  await client.query("savepoint gap");
  try { const r = await client.query(sql, params); await client.query("release savepoint gap"); return r.rowCount ?? 0; }
  catch (error) { await client.query("rollback to savepoint gap"); return error instanceof Error ? error.message : "error"; }
}

async function insertRows(client: PoolClient, m: Meta, tenantId: string, n: number): Promise<number | string> {
  const tId = m.tenantUuid ? TU : T;
  const names: string[] = []; const values: string[] = [];
  for (const c of m.cols) {
    if (c.generated || neverStamp(m.table, c.name)) continue;
    const k = `'${m.table}:${c.name}:' || g::text`;
    const v = c.name === "tenant_id" ? tId : c.name === "id" && m.idType === "uuid" ? `md5('gaprow:' || ${T} || ':${m.table}:' || g::text)::uuid`
      : c.name === "id" ? null : /^(created_at|updated_at)$/.test(c.name) ? `now() - (g || ' days')::interval` : valueSql(m, c, k, `(now() - (g || ' days')::interval)`, null, `'${m.table}:' || g::text`);
    if (v === null) continue;
    names.push(`"${c.name}"`); values.push(v);
  }
  const conflict = "on conflict do nothing";
  return attempt(client, `insert into "${m.table}" (${names.join(",")}) select ${values.join(",")} from generate_series(1, ${n}) g ${conflict}`, [tenantId]);
}

/** Global (tenant-less) catalogue the agent tables point at; the assistant registers its tools under these codes. */
const AGENT_TOOLS = ["workforce_analysis", "leave_balance_lookup", "policy_search"] as const;

async function seedGlobalCatalogues(ctx: Ctx): Promise<void> {
  for (const code of AGENT_TOOLS) {
    await ctx.pool.query(`insert into agent_tools (id, attributes) select md5('agent_tool:' || $1::text)::uuid, jsonb_build_object('code', $1::text, 'source', 'seed')
        where not exists (select 1 from agent_tools where attributes->>'code' = $1::text)`, [code]);
  }
  // Pay component labels live in src/locales/<lang>/payroll.json; the catalogue row points at that key.
  await ctx.pool.query(`insert into ui_namespaces (name) select 'payroll' where not exists (select 1 from ui_namespaces where name = 'payroll')`);
  await ctx.pool.query(`insert into ui_messages (namespace_id, message_key, source_file, source_pointer, published)
      select n.id, 'component.' || lower(c.code), 'src/locales/en/payroll.json', '/component/' || lower(c.code), true
        from (select distinct code from payroll_component_definitions) c cross join (select id from ui_namespaces where name = 'payroll' limit 1) n
       where not exists (select 1 from ui_messages m where m.namespace_id = n.id and m.message_key = 'component.' || lower(c.code))`);
  await ctx.pool.query(`update payroll_component_definitions d set label_message_id = m.id
      from ui_messages m join ui_namespaces n on n.id = m.namespace_id and n.name = 'payroll'
     where d.tenant_id::text = $1 and d.label_message_id is null and m.message_key = 'component.' || lower(d.code)`, [ctx.tenantId]);
}

export async function gaps(ctx: Ctx): Promise<string> {
  await seedGlobalCatalogues(ctx);
  const metas = await loadMeta(ctx);
  let updated = 0; let inserted = 0; let failed: string[] = [];
  // Several passes: a table whose parent was empty in pass 1 gets its references in pass 2.
  for (let pass = 1; pass <= MAX_PASSES; pass += 1) {
  const before = updated + inserted; failed = [];
  for (const m of metas) {
    if (NEVER_FILL.has(m.table)) continue;
    const counts = m.cols.map((c, i) => `count("${c.name}")::int c${i}`).join(",");
    const row = (await ctx.pool.query<Record<string, number>>(`select count(*)::int n, ${counts} from "${m.table}" where tenant_id::text = $1`, [ctx.tenantId])).rows[0]!;
    const empty = Number(row.n) === 0 ? [] : m.cols.filter((c, i) => Number(row[`c${i}`]) === 0 && !c.generated && !neverStamp(m.table, c.name));
    if (Number(row.n) > 0 && !empty.length) continue;
    const client = await ctx.pool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)", [ctx.tenantId]);
      if (Number(row.n) === 0) {
        const r = await insertRows(client, m, ctx.tenantId, ROWS_FOR_EMPTY);
        if (typeof r === "number") inserted += r; else failed.push(`${m.table} (insert): ${r}`);
      } else {
        const key = m.hasId ? "r.id::text" : "r.ctid::text";
        const base = m.cols.some((c) => c.name === "created_at") ? "coalesce(r.created_at, now())" : "now()";
        let needInsert = false;
        for (const [table, a, b] of PAIRS) {
          if (table !== m.table || !empty.some((c) => c.name === a)) continue;
          const ca = m.cols.find((c) => c.name === a)!; const cb = m.cols.find((c) => c.name === b)!; // both exist: the pair is declared for this table
          const r = await attempt(client, `update "${m.table}" r set "${a}" = ${valueSql(m, ca, `${key} || '${a}'`, base, null)}, "${b}" = ${valueSql(m, cb, `${key} || '${a}'`, base, null)}
              where r.tenant_id::text = $1 and r."${a}" is null and abs(hashtext(${key} || '${a}')) % 100 < ${SHARE_PCT}`, [ctx.tenantId]);
          if (typeof r === "number") updated += r; else ctx.log(`gaps: ${m.table}.${a}+${b} pair refused (${r.slice(0, 120)})`);
        }
        const paired = new Set(PAIRS.filter(([t]) => t === m.table).flatMap(([, a, b]) => [a, b]));
        for (const c of empty.filter((x) => !paired.has(x.name))) {
          const pct = LIFECYCLE.test(c.name) ? LIFECYCLE_PCT : SHARE_PCT;
          const v = valueSql(m, c, `${key} || '${c.name}'`, base, m.hasId ? "r.id::text" : null);
          if (!v) { failed.push(`${m.table}.${c.name}: unsupported type ${c.type}/${c.udt}`); continue; }
          const first = m.hasId ? `or r.id = (select min(id::text)::${m.idType === "uuid" ? "uuid" : m.idType === "text" ? "text" : "bigint"} from "${m.table}" where tenant_id::text = $1)` : "";
          const r = await attempt(client, `update "${m.table}" r set "${c.name}" = ${v} where r.tenant_id::text = $1 and r."${c.name}" is null and (${v}) is not null and (abs(hashtext(${key} || '${c.name}')) % 100 < ${pct} ${first})`, [ctx.tenantId]);
          if (typeof r === "number" && r > 0) updated += r; else needInsert = true;
          if (typeof r === "string") ctx.log(`gaps: ${m.table}.${c.name} update refused (${r.slice(0, 120)})`);
        }
        if (needInsert) {
          const r = await insertRows(client, m, ctx.tenantId, 2);
          if (typeof r === "number") inserted += r; else failed.push(`${m.table} (append): ${r}`);
        }
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      failed.push(`${m.table}: ${error instanceof Error ? error.message : "error"}`);
    } finally { client.release(); }
  }
  if (updated + inserted === before) break;
  }
  failed.forEach((f) => ctx.log(`gaps: not filled ${f.slice(0, 220)}`));
  return `${updated} value(s) set on existing rows; ${inserted} complete row(s) added; ${failed.length} item(s) not filled`;
}
