/**
 * Display names for the organisation codes an employee record stores.
 *
 * The imported roster keeps codes (OU-100, DEP-ENG, LOC-BLR) in the denormalised `employees.department` /
 * `employees.location` columns; the names live in the tenant's People Core masters
 * (`departments.attributes->>'name'` / `locations.attributes->>'name'`, keyed by `attributes->>'code'`).
 * Screens must show the name, never the code, so every query that returns these columns for display selects
 * the label built here. Records created in-app that already hold a name match no code and keep the stored value.
 *
 * These builders return trusted, parameter-free SQL text (aliases are validated identifiers). Tagged-template
 * call sites embed them with `sqlClient.unsafe(...)`; string queries interpolate them directly. The lookups
 * are tenant-correlated (`master.tenant_id = <alias>.tenant_id`) and run inside the caller's `tenantTx`, so RLS
 * still applies to the master tables.
 */

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

function identifier(name: string): string {
  if (!IDENTIFIER.test(name)) throw new Error(`Invalid SQL identifier for an organisation label: ${name}`);
  return name;
}

/** The master's name when present, else the stored value; blank values read as null. */
export function orgLabelSql(nameExpression: string, storedExpression: string): string {
  return `coalesce(nullif(trim(${nameExpression}), ''), nullif(trim(${storedExpression}), ''))`;
}

type MasterTable = "departments" | "locations";

/**
 * Name of the master record whose code equals `codeExpression`, in the tenant `tenantExpression`; else the
 * stored value. Both expressions are trusted SQL written by the caller (columns, never user input).
 */
export function masterLabelSql(table: MasterTable, tenantExpression: string, codeExpression: string): string {
  const name = `(select m.attributes->>'name' from ${table} m
      where m.tenant_id = ${tenantExpression} and m.attributes->>'code' = ${codeExpression}
      order by m.created_at asc limit 1)`;
  return orgLabelSql(name, codeExpression);
}

/** Department display label for an `employees` row aliased `alias` (needs `<alias>.tenant_id`). */
export function departmentNameSql(alias = "e"): string {
  const a = identifier(alias);
  return masterLabelSql("departments", `${a}.tenant_id`, `${a}.department`);
}

/** Location display label for an `employees` row aliased `alias` (needs `<alias>.tenant_id`). */
export function locationNameSql(alias = "e"): string {
  const a = identifier(alias);
  return masterLabelSql("locations", `${a}.tenant_id`, `${a}.location`);
}

/**
 * Department label for a code copied into a record's `attributes.department` (row aliased `alias` with
 * `tenant_id` and `attributes`), e.g. referrals and generic module records created from an employee.
 */
export function attributeDepartmentNameSql(alias: string): string {
  const a = identifier(alias);
  return masterLabelSql("departments", `${a}.tenant_id`, `(${a}.attributes->>'department')`);
}
