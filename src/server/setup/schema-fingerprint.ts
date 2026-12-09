/** Read-only structural fingerprint of a Postgres database and a pure diff of two fingerprints (schema parity checks). */
import type { Pool } from "pg";

export type Fingerprint = Record<string, string[]>;
export type FingerprintDiff = Record<string, { onlyA: string[]; onlyB: string[] }>;

const APP_SCHEMAS = "('public','app','platform')";
const EXCLUDED_RELATIONS = "not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')";

export const FINGERPRINT_QUERIES: Readonly<Record<string, string>> = {
  tables: `select n.nspname||'.'||c.relname||' kind='||c.relkind::text||' rls='||c.relrowsecurity||' force='||c.relforcerowsecurity as v
    from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname in ${APP_SCHEMAS} and c.relkind in ('r','p','v','m') and ${EXCLUDED_RELATIONS}`,
  columns: `select n.nspname||'.'||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' null='||(not a.attnotnull)||' default='||coalesce(pg_get_expr(d.adbin,d.adrelid),'')||' gen='||a.attgenerated::text as v
    from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
    where n.nspname in ${APP_SCHEMAS} and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped and ${EXCLUDED_RELATIONS}`,
  constraints: `select n.nspname||'.'||c.relname||' '||k.conname||' '||pg_get_constraintdef(k.oid) as v
    from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where k.contype <> 'n' and n.nspname in ${APP_SCHEMAS}`,
  indexes: `select schemaname||'.'||tablename||' '||indexdef as v from pg_indexes where schemaname in ${APP_SCHEMAS}`,
  triggers: `select n.nspname||'.'||c.relname||' '||pg_get_triggerdef(t.oid) as v
    from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace where not t.tgisinternal and n.nspname in ${APP_SCHEMAS}`,
  functions: `select n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||') md5='||md5(pg_get_functiondef(p.oid)) as v
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ${APP_SCHEMAS} and p.prokind in ('f','p')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')`,
  policies: `select schemaname||'.'||tablename||' '||policyname||' cmd='||cmd::text||' roles='||array_to_string(roles,',')||' using='||coalesce(qual,'')||' check='||coalesce(with_check,'') as v
    from pg_policies where schemaname in ${APP_SCHEMAS}`,
  roles: `select rolname||' login='||rolcanlogin||' super='||rolsuper||' bypassrls='||rolbypassrls||' createdb='||rolcreatedb||' createrole='||rolcreaterole as v
    from pg_roles where rolname !~ '^(pg_|neon|cloud_|azure|rds|postgres$)' and rolname not like '%_owner' and not rolcanlogin`,
  memberships: `select r.rolname||' member '||m.rolname as v from pg_auth_members a join pg_roles r on r.oid=a.roleid join pg_roles m on m.oid=a.member
    where r.rolname in ('app_runtime')`,
  grants: `select grantee||' '||table_schema||'.'||table_name||' '||string_agg(privilege_type,',' order by privilege_type) as v
    from information_schema.role_table_grants where grantee='app_runtime' and table_schema in ${APP_SCHEMAS} group by grantee,table_schema,table_name`,
  extensions: `select extname as v from pg_extension where extname not in ('plpgsql','vector')`,
};

/** Runs every fingerprint query in one read-only transaction. */
export async function fingerprint(pool: Pool): Promise<Fingerprint> {
  const client = await pool.connect();
  try {
    await client.query("begin transaction read only");
    const out: Fingerprint = {};
    for (const [key, sql] of Object.entries(FINGERPRINT_QUERIES)) {
      out[key] = (await client.query<{ v: string }>(sql)).rows.map((r) => r.v).sort();
    }
    await client.query("rollback");
    return out;
  } finally {
    client.release();
  }
}

/** Set difference per category; categories that match are omitted. */
export function diffFingerprints(a: Fingerprint, b: Fingerprint): FingerprintDiff {
  const out: FingerprintDiff = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const setA = new Set(a[key] ?? []);
    const setB = new Set(b[key] ?? []);
    const onlyA = [...setA].filter((v) => !setB.has(v));
    const onlyB = [...setB].filter((v) => !setA.has(v));
    if (onlyA.length || onlyB.length) out[key] = { onlyA, onlyB };
  }
  return out;
}

/** Public tables that have a tenant_id column but no row-level security; this list must always be empty. */
export const TENANT_TABLES_WITHOUT_RLS_QUERY = `select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity
  and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
  order by 1`;

export async function tenantTablesWithoutRls(pool: Pick<Pool, "query">): Promise<string[]> {
  return (await pool.query<{ t: string }>(TENANT_TABLES_WITHOUT_RLS_QUERY)).rows.map((r) => r.t);
}

/** Failure message for the fresh-database verification, or null when every tenant table is under RLS. */
export function rlsGapFailure(tables: readonly string[]): string | null {
  return tables.length ? `tenant tables without row-level security: ${tables.join(", ")}` : null;
}
