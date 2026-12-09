import { type Db, exec, rows, savepoint } from "../demo-data/db";

/** Source tag on every row this filler writes, so the demo cleaner can find it. */
export const FILL_SOURCE = "demo_seed";
/** Lines per statutory return, bounded so one run stays inside a serverless-sized transaction. */
const RETURN_LINE_LIMIT = 500;

export type FillOutcome = { section: string; inserted: number; error?: string };

/**
 * Fills tables that the other seeders leave empty, deriving every row from existing tenant data
 * (never inventing figures): GL lines from GL batches, statutory returns from the latest finalised payroll run,
 * and an integration connection per catalogue entry. Each section runs under its own savepoint and is idempotent.
 * The caller owns the transaction and sets app.tenant_id first.
 */
export async function fillEmptyTables(db: Db, tenantId: string): Promise<FillOutcome[]> {
  const sections: Array<[string, () => Promise<number>]> = [
    ["payroll_jurisdictions", () => payrollJurisdictions(db)],
    ["payroll_profiles", () => payrollProfiles(db, tenantId)],
    ["payroll_profile_components", () => payrollProfileComponents(db, tenantId)],
    ["vp_gl_lines", () => glLines(db, tenantId)],
    ["statutory_returns", () => statutoryReturns(db, tenantId)],
    ["statutory_return_lines", () => statutoryReturnLines(db, tenantId)],
    ["integration_connections", () => integrationConnections(db, tenantId)],
  ];
  const out: FillOutcome[] = [];
  for (const [section, work] of sections) {
    const result = await savepoint(db, `fill_${section}`, work);
    out.push({ section, inserted: result.value ?? 0, ...(result.error ? { error: result.error.message } : {}) });
  }
  return out;
}

/** Balanced pair per batch: salary expense debit, salary payable credit (amounts from the batch). */
async function glLines(db: Db, tenantId: string): Promise<number> {
  const accounts = await rows<{ code: string }>(db, `select coalesce(split_part(attributes->>'name', ' ', 1), attributes->>'code') code from gl_accounts where tenant_id = $1 order by attributes->>'code' limit 2`, [tenantId]);
  const expense = accounts[0]?.code;
  const payable = accounts[1]?.code ?? expense;
  if (!expense || !payable) return 0;
  let n = await exec(db, `insert into vp_gl_lines (tenant_id, batch_id, account_code, component_code, debit_minor, credit_minor, narration)
    select b.tenant_id, b.id, $2, 'GROSS', b.debit_minor, 0, 'Payroll ' || r.period || ' salary expense'
      from vp_gl_batches b join payroll_runs r on r.id = b.payroll_run_id
     where b.tenant_id = $1 and b.debit_minor > 0 and not exists (select 1 from vp_gl_lines l where l.batch_id = b.id)`, [tenantId, expense]);
  n += await exec(db, `insert into vp_gl_lines (tenant_id, batch_id, account_code, component_code, debit_minor, credit_minor, narration)
    select b.tenant_id, b.id, $2, 'NET', 0, b.credit_minor, 'Payroll ' || r.period || ' salary payable'
      from vp_gl_batches b join payroll_runs r on r.id = b.payroll_run_id
     where b.tenant_id = $1 and b.credit_minor > 0 and not exists (select 1 from vp_gl_lines l where l.batch_id = b.id and l.credit_minor > 0)`, [tenantId, payable]);
  return n;
}

/** One return per statutory form of the entity's jurisdiction for the latest finalised pay period. */
async function statutoryReturns(db: Db, tenantId: string): Promise<number> {
  return exec(db, `with latest as (
      select r.pay_period_id, r.period from payroll_runs r where r.tenant_id = $1 and r.status in ('finalized', 'finalised', 'approved', 'paid', 'locked')
      order by r.period desc limit 1)
    insert into statutory_returns (tenant_id, legal_entity_id, pay_period_id, statutory_form_id, attributes)
    select $1::uuid, le.id, latest.pay_period_id, f.id,
           jsonb_build_object('code', 'SR-' || (f.attributes->>'code') || '-' || le.code || '-' || latest.period, 'name', (f.attributes->>'name') || ' ' || latest.period,
                              'period', latest.period, 'status', 'prepared', 'source', $2::text)
      from latest cross join legal_entities le join statutory_forms f on f.jurisdiction_id = le.jurisdiction_id
     where le.tenant_id = $1 and le.status = 'active'
       and not exists (select 1 from statutory_returns s where s.tenant_id = $1 and s.legal_entity_id = le.id and s.statutory_form_id = f.id and s.pay_period_id = latest.pay_period_id)`, [tenantId, FILL_SOURCE]);
}

/** Lines per return: one per employee paid in that period's run (gross from the run line attributes when present). */
async function statutoryReturnLines(db: Db, tenantId: string): Promise<number> {
  return exec(db, `insert into statutory_return_lines (tenant_id, statutory_return_id, employee_id, attributes)
    select s.tenant_id, s.id, pre.employee_id,
           jsonb_build_object('code', 'SRL-' || e.employee_code, 'name', e.first_name || ' ' || e.last_name, 'employee_code', e.employee_code,
                              'gross_minor', pre.attributes->'gross_minor', 'source', $2::text)
      from statutory_returns s
      join payroll_runs r on r.tenant_id = s.tenant_id and r.pay_period_id = s.pay_period_id
      join lateral (select p.employee_id, p.attributes from payroll_run_employees p where p.tenant_id = s.tenant_id and p.payroll_run_id = r.id order by p.employee_id limit $3) pre on true
      join employees e on e.id = pre.employee_id
     where s.tenant_id = $1
       and not exists (select 1 from statutory_return_lines l where l.tenant_id = s.tenant_id and l.statutory_return_id = s.id and l.employee_id = pre.employee_id)`, [tenantId, FILL_SOURCE, RETURN_LINE_LIMIT]);
}

/** A not-yet-authorised connection per catalogue entry (no credentials: those are entered by an administrator). */
async function integrationConnections(db: Db, tenantId: string): Promise<number> {
  return exec(db, `insert into integration_connections (tenant_id, integration_catalog_id, legal_entity_id, attributes)
    select $1::uuid, c.id, (select le.id from legal_entities le where le.tenant_id = $1 and le.parent_legal_entity_id is null order by le.code limit 1),
           jsonb_build_object('code', 'CONN-' || (c.attributes->>'code'), 'name', c.attributes->>'name', 'status', 'not_connected', 'source', $2::text)
      from integration_catalog c
     where not exists (select 1 from integration_connections i where i.tenant_id = $1 and i.integration_catalog_id = c.id)`, [tenantId, FILL_SOURCE]);
}

/** One payroll jurisdiction per catalogued jurisdiction (global reference; code, country and currency come from the catalogue). */
async function payrollJurisdictions(db: Db): Promise<number> {
  return exec(db, `insert into payroll_jurisdictions (code, country_code, currency_code)
    select j.code, c.iso_code, c.default_currency_code from jurisdictions j join countries c on c.id = j.country_id
     where length(c.iso_code) = 2 and length(c.default_currency_code) = 3 on conflict (code) do nothing`);
}

/** One monthly payroll profile per active employee, from their joining date, in the jurisdiction of their legal entity. */
async function payrollProfiles(db: Db, tenantId: string): Promise<number> {
  return exec(db, `insert into payroll_profiles (tenant_id, employee_id, jurisdiction_code, pay_frequency, effective_from)
    select e.tenant_id, e.id, j.code, 'monthly', e.joining_date
      from employees e join legal_entities le on le.id = e.legal_entity_id and le.tenant_id = e.tenant_id
      join jurisdictions j on j.id = le.jurisdiction_id join payroll_jurisdictions pj on pj.code = j.code
     where e.tenant_id = $1 and e.status = 'active' and e.joining_date is not null
    on conflict (tenant_id, employee_id, effective_from) do nothing`, [tenantId]);
}

/** The profile's base earning: the employee's basic salary against the tenant's first earning definition. */
async function payrollProfileComponents(db: Db, tenantId: string): Promise<number> {
  return exec(db, `insert into payroll_profile_components (tenant_id, profile_id, component_id, amount_minor)
    select p.tenant_id, p.id, d.id, greatest(coalesce(e.basic_salary_minor, 0), 0)
      from payroll_profiles p join employees e on e.id = p.employee_id and e.tenant_id = p.tenant_id
      cross join lateral (select id from payroll_component_definitions where tenant_id = p.tenant_id and kind = 'earning' order by code limit 1) d
     where p.tenant_id = $1
    on conflict (tenant_id, profile_id, component_id) do nothing`, [tenantId]);
}
