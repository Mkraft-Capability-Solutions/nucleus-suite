/**
 * Volume phase, hiring: requisitions (a replacement for every leaver plus planned additions), candidates, applications and their stage
 * history across the pipeline (stages and terminal outcomes as the talent service defines them), and the job_requisitions register.
 */
import { inTenantTx, rnd, T, TU, uid, type Ctx } from "./core";

const STAGE_FLOW = ["applied", "screening", "shortlisted", "interview", "background", "offer_review", "offered", "accepted", "converted"] as const;
const TERMINAL = ["rejected", "withdrawn", "declined"] as const;
/** Share of applications ending in each stage (cumulative thresholds over one uniform draw, in this order). */
const STAGE_MIX: ReadonlyArray<readonly [string, number]> = [
  ["applied", 0.14], ["screening", 0.30], ["shortlisted", 0.42], ["interview", 0.53], ["background", 0.56], ["offer_review", 0.58], ["offered", 0.60],
  ["accepted", 0.62], ["converted", 0.64], ["rejected", 0.93], ["withdrawn", 0.97], ["declined", 1.0],
];
/** An early-stage application on a requisition older than this many days has been dispositioned. */
const STALE_AFTER_DAYS = 75;
const ADDITIONS_HEADCOUNT_DIVISOR = 8;
const MIN_ADDITIONS_PER_DEPARTMENT = 2;
const APPLICATIONS_MIN = 8;
const APPLICATIONS_SPREAD = 14;
const STAGE_GAP_DAYS = 3;
const SOURCES = ["Careers site", "Employee referral", "Job board", "Recruitment agency", "Campus drive", "Professional network"] as const;
const FIRST = ["Aarav", "Vivaan", "Aditya", "Arjun", "Kabir", "Rohan", "Ishaan", "Karan", "Neha", "Priya", "Ananya", "Diya", "Meera", "Kavya", "Riya", "Sneha", "Pooja", "Isha", "Tanvi", "Nikhil", "Rahul", "Sanjay", "Varun", "Deepak", "Anjali", "Shreya", "Manish", "Harsh", "Swati", "Gaurav"] as const;
const LAST = ["Sharma", "Verma", "Iyer", "Nair", "Reddy", "Patel", "Mehta", "Gupta", "Kulkarni", "Joshi", "Bose", "Das", "Menon", "Pillai", "Chopra", "Malhotra", "Bhat", "Rao", "Singh", "Khan", "Desai", "Shetty", "Agarwal", "Kapoor"] as const;
const OPEN_STATUS_MIX = "case when s.age < 10 then 'draft' when s.r < 0.45 then 'approved' when s.r < 0.85 then 'filled' when s.r < 0.93 then 'closed' else 'on_hold' end";

export async function hiring(ctx: Ctx): Promise<string> {
  const out: string[] = [];
  await inTenantTx(ctx, async (db) => {
    const q = async (label: string, sql: string, params: unknown[] = []) => { try { out.push(`${label} ${(await db.query(sql, [ctx.tenantId, ...params])).rowCount}`); } catch (error) { throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`); } };
    const hm = (dept: string) => `(select e.id from employees e where e.tenant_id = ${TU} and e.department = ${dept} order by (e.status = 'active') desc, e.designation_level desc, e.employee_code limit 1)`;

    // Replacement requisitions: one per leaver (raised when the resignation was recorded).
    await q("replacement requisitions", `
      insert into requisitions (id, tenant_id, department_id, hiring_manager_employee_id, attributes, created_at, updated_at)
      select ${uid("rq", "'R:' || s.eid")}, ${TU}, d.id, coalesce(${hm("s.dept")}, s.eid),
             jsonb_build_object('code', 'REQ-R-' || s.code, 'title', 'Replacement - ' || s.designation, 'designation', s.designation, 'requisition_type', 'replacement', 'positions', 1,
               'replacing_employee_id', s.eid::text, 'status', ${OPEN_STATUS_MIX}, 'opened_on', to_char(s.opened, 'YYYY-MM-DD'), 'source', 'volume_seed',
               'approved_at', case when s.age >= 10 then to_char(s.opened + 3, 'YYYY-MM-DD') end, 'department', s.dept), s.opened::timestamp + interval '10 hours', s.opened::timestamp + interval '10 hours'
        from (select e.id eid, e.employee_code code, e.designation, e.department dept, (oc.attributes->>'resigned_on')::date + 2 opened,
                     ($2::date - ((oc.attributes->>'resigned_on')::date + 2)) age, ${rnd("e.id::text", 31)} r
                from offboarding_cases oc join employments em on em.tenant_id = oc.tenant_id and em.id = oc.employment_id join employees e on e.tenant_id = em.tenant_id and e.id = em.employee_id
               where oc.tenant_id = ${TU} and oc.attributes->>'source' = 'volume_seed') s
        join departments d on d.tenant_id = ${TU} and d.attributes->>'code' = s.dept
      on conflict do nothing`, [ctx.today]);

    await q("addition requisitions", `
      insert into requisitions (id, tenant_id, department_id, hiring_manager_employee_id, attributes, created_at, updated_at)
      select ${uid("rq", "'A:' || s.dcode || ':' || s.i")}, ${TU}, s.did, coalesce(${hm("s.dcode")}, (select id from employees where tenant_id = ${TU} order by employee_code limit 1)),
             jsonb_build_object('code', 'REQ-A-' || s.dcode || '-' || s.i, 'title', s.title, 'designation', s.title, 'requisition_type', 'addition', 'positions', 1 + (s.r2 < 0.2)::int,
               'status', ${OPEN_STATUS_MIX}, 'opened_on', to_char(s.opened, 'YYYY-MM-DD'), 'source', 'volume_seed', 'approved_at', case when s.age >= 10 then to_char(s.opened + 4, 'YYYY-MM-DD') end, 'department', s.dcode),
             s.opened::timestamp + interval '11 hours', s.opened::timestamp + interval '11 hours'
        from (select d.id did, d.attributes->>'code' dcode, g.i, ${rnd("(d.id::text || g.i)", 32)} r, ${rnd("(d.id::text || g.i)", 33)} r2,
                     (select (array_agg(distinct e.designation))[1 + floor(${rnd("(d.id::text || g.i)", 34)} * count(distinct e.designation))::int % count(distinct e.designation)] from employees e where e.tenant_id = ${TU} and e.department = d.attributes->>'code') title,
                     ($3::date + floor(${rnd("(d.id::text || g.i)", 35)} * ($2::date - $3::date - 5))::int) opened,
                     ($2::date - ($3::date + floor(${rnd("(d.id::text || g.i)", 35)} * ($2::date - $3::date - 5))::int)) age
                from departments d cross join lateral generate_series(1, greatest(${MIN_ADDITIONS_PER_DEPARTMENT}, round((select count(*) from employees e where e.tenant_id = ${TU} and e.department = d.attributes->>'code') / ${ADDITIONS_HEADCOUNT_DIVISOR}.0)::int)) g(i)
               where d.tenant_id = ${TU}
                 and exists (select 1 from employees e where e.tenant_id = ${TU} and e.department = d.attributes->>'code')) s
       where s.title is not null
      on conflict do nothing`, [ctx.today, ctx.windowStart]);

    await q("job requisitions", `
      insert into job_requisitions (id, tenant_id, employee_id, status, attributes, created_at, updated_at)
      select ${uid("jr", "r.id::text")}, ${T}, r.hiring_manager_employee_id, case r.attributes->>'status' when 'approved' then 'open' when 'filled' then 'closed' when 'closed' then 'closed' else r.attributes->>'status' end,
             jsonb_build_object('code', 'JR-' || (r.attributes->>'code'), 'title', r.attributes->>'title', 'department', r.attributes->>'department', 'requisition_id', r.id::text,
               'positions', r.attributes->'positions', 'requisition_type', r.attributes->>'requisition_type', 'opened_on', r.attributes->>'opened_on', 'source', 'volume_seed'), r.created_at, r.created_at
        from requisitions r where r.tenant_id = ${TU} and r.attributes->>'source' = 'volume_seed' on conflict do nothing`);

    // Candidates and applications for every requisition that has been approved at some point.
    const N = `${APPLICATIONS_MIN} + floor(${rnd("r.id::text", 42)} * ${APPLICATIONS_SPREAD})::int`;
    const mix = STAGE_MIX.map(([st, t]) => `when b.r < ${t} then '${st}'`).join(" ");
    const flow = `array['${STAGE_FLOW.join("','")}']`;
    const staged = `with base as (
        select r.id rid, r.attributes->>'code' rcode, r.attributes->>'status' rstatus, j.j, (r.attributes->>'code') || ':' || j.j k,
               ($2::date - (r.attributes->>'opened_on')::date) age, ((r.attributes->>'opened_on')::date + 1 + floor(${rnd("(r.id::text || j.j)", 49)} * 20)::int) applied,
               ${rnd("(r.id::text || j.j)", 50)} r, ${rnd("(r.id::text || j.j)", 51)} rr
          from requisitions r cross join lateral generate_series(1, ${N}) j(j)
         where r.tenant_id = ${TU} and r.attributes->>'source' = 'volume_seed' and r.attributes->>'status' in ('approved', 'filled', 'closed', 'on_hold')),
      pre as (select b.*, case ${mix} end p from base b),
      staged as (select b.*, case when b.j = 1 and b.rstatus = 'filled' then 'converted' when b.age > ${STALE_AFTER_DAYS} and b.p in ('applied', 'screening') then 'rejected' else b.p end stage from pre b),
      located as (select s.*, ${TERMINAL.length ? `s.stage in ('${TERMINAL.join("','")}')` : "false"} terminal,
                         case when s.stage in ('${TERMINAL.join("','")}') then 1 + floor(s.rr * 4)::int else array_position(${flow}, s.stage) end idx from staged s)`;
    await q("candidates", `${staged}
      insert into candidates (id, tenant_id, attributes, created_at, updated_at)
      select ${uid("cand", "a.k")}, ${TU}, jsonb_build_object('name', f.n || ' ' || l.n, 'email', lower(f.n || '.' || l.n || (100 + floor(${rnd("a.k", 41)} * 900)::int)) || '@example.com',
               'phone', '+91 9' || lpad(floor(${rnd("a.k", 43)} * 1000000000)::bigint::text, 9, '0'), 'source', ($3::text[])[1 + floor(${rnd("a.k", 44)} * ${SOURCES.length})::int % ${SOURCES.length}],
               'experience_years', floor(${rnd("a.k", 45)} * 14)::int, 'consent', true, 'record_source', 'volume_seed'),
             a.applied::timestamp + interval '8 hours', a.applied::timestamp + interval '8 hours'
        from located a
        cross join lateral (select ($4::text[])[1 + floor(${rnd("a.k", 47)} * ${FIRST.length})::int % ${FIRST.length}] n) f
        cross join lateral (select ($5::text[])[1 + floor(${rnd("a.k", 48)} * ${LAST.length})::int % ${LAST.length}] n) l
       where a.applied <= $2::date
      on conflict do nothing`, [ctx.today, [...SOURCES], [...FIRST], [...LAST]]);

    await q("applications", `${staged}
      insert into applications (id, tenant_id, candidate_id, requisition_id, attributes, created_at, updated_at)
      select ${uid("app", "a.k")}, ${TU}, ${uid("cand", "a.k")}, a.rid,
             jsonb_build_object('stage', a.stage, 'applied_on', to_char(a.applied, 'YYYY-MM-DD'), 'consent', true, 'source', 'volume_seed', 'requisition_code', a.rcode),
             a.applied::timestamp + interval '9 hours', least($2::date, a.applied + (a.idx - 1) * ${STAGE_GAP_DAYS})::timestamp + interval '9 hours'
        from located a where a.applied <= $2::date
          and exists (select 1 from candidates c where c.tenant_id = ${TU} and c.id = ${uid("cand", "a.k")})
      on conflict do nothing`, [ctx.today]);

    await q("stage history", `${staged}
      insert into application_stage_history (id, tenant_id, application_id, actor_membership_id, attributes, created_at, updated_at)
      select ${uid("ash", "a.k || ':' || g.step")}, ${TU}, ${uid("app", "a.k")},
             (select m.id from memberships m where m.tenant_id = ${TU} and m.status = 'active' order by (m.role = 'hr-admin') desc, m.created_at limit 1),
             jsonb_build_object('from', case when g.step = 0 then null else (${flow})[g.step] end,
                                'to', case when g.step = 0 then 'applied' when g.step < a.idx then (${flow})[g.step + 1] else a.stage end, 'source', 'volume_seed'),
             least($2::date, a.applied + g.step * ${STAGE_GAP_DAYS})::timestamp + interval '10 hours', least($2::date, a.applied + g.step * ${STAGE_GAP_DAYS})::timestamp + interval '10 hours'
        from located a cross join lateral generate_series(0, (a.idx - 1) + (case when a.terminal then 1 else 0 end)) g(step)
       where a.applied <= $2::date and exists (select 1 from applications x where x.tenant_id = ${TU} and x.id = ${uid("app", "a.k")})
      on conflict do nothing`, [ctx.today]);
  });
  return out.join(", ");
}
