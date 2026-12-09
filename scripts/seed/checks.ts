/** Shared consistency checks (from-sheet dry run and seed:coverage). `$1` is the tenant id as text. */

/** Employees whose department or location code has no named row in `departments` / `locations` (the UI resolves names through those two tables). Must be 0. */
export const UNNAMED_CODES_SQL = `select count(*)::int n from employees e where e.tenant_id::text = $1 and (
  (e.department is not null and not exists (select 1 from departments d where d.tenant_id = e.tenant_id and d.attributes->>'code' = e.department and coalesce(d.attributes->>'name', '') <> '' and d.attributes->>'name' <> e.department))
  or (e.location is not null and not exists (select 1 from locations l where l.tenant_id = e.tenant_id and l.attributes->>'code' = e.location and coalesce(l.attributes->>'name', '') <> '' and l.attributes->>'name' <> e.location
      and coalesce(l.attributes->>'city', '') <> '' and coalesce(l.attributes->>'state', '') <> '')))`;

/** Employees that report to nobody (must be exactly 1 per company) and employees whose manager is outside the company. */
export const REPORTING_SQL = `select count(*) filter (where manager_employee_id is null)::int roots,
  count(*) filter (where manager_employee_id is not null and not exists (select 1 from employees m where m.id = e.manager_employee_id and m.tenant_id = e.tenant_id))::int foreign_managers, count(*)::int employees
  from employees e where tenant_id::text = $1`;
