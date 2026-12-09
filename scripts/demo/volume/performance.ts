/**
 * Volume phase, performance: three review cycles (two closed, one open) with a participant row for every eligible employee and
 * self/manager responses for most of them, plus the goal cycle with department objectives, individual objectives and key results.
 */
import { inTenantTx, rnd, T, TU, uid, type Ctx } from "./core";

const COMPETENCIES = ["delivery", "quality", "collaboration", "ownership", "learning"] as const;
const SUMMARIES: Readonly<Record<number, readonly string[]>> = {
  1: ["Did not meet the agreed objectives; a support plan is in place.", "Significant gaps against expectations this period."],
  2: ["Partially met expectations; consistency needs to improve.", "Delivered some objectives; quality of follow-through was uneven."],
  3: ["Met expectations and delivered reliably against the plan.", "Solid contribution with steady progress on objectives."],
  4: ["Exceeded expectations and raised the bar for the team.", "Strong delivery with visible ownership and collaboration."],
  5: ["Outstanding impact well beyond the role.", "Exceptional results and a clear role model for others."],
};
const DEPARTMENT_OBJECTIVES = ["Improve delivery predictability", "Raise quality and customer satisfaction", "Strengthen team capability", "Reduce operating cost and rework"] as const;
const INDIVIDUAL_OBJECTIVES = ["Deliver committed milestones on schedule", "Reduce defects and rework in own area", "Complete role-specific certification", "Mentor a new joiner to full productivity", "Improve stakeholder satisfaction score", "Automate a recurring manual task"] as const;
const KEY_RESULT_TITLES = ["Milestones delivered on time", "Quality checks passed first time", "Training hours completed", "Stakeholder score", "Tasks automated"] as const;
const KEY_RESULT_UNITS = ["pct", "pct", "hours", "score", "count"] as const;
const KEY_RESULT_TARGETS = [95, 98, 40, 90, 6] as const;
const ELIGIBLE_SERVICE_DAYS = 90;
const CLOSED_COVERAGE = 0.92;
const OPEN_SELF_COVERAGE = 0.55;
const OPEN_MANAGER_COVERAGE = 0.25;

export async function performance(ctx: Ctx): Promise<string> {
  const year = Number(ctx.today.slice(0, 4));
  const cycles = [
    { code: `RC-${year - 1}-ANNUAL`, name: `Annual review ${year - 1}`, start: `${year - 1}-01-01`, end: `${year - 1}-12-31`, status: "closed" },
    { code: `RC-${year}-MID`, name: `Mid-year review ${year}`, start: `${year}-01-01`, end: `${year}-06-30`, status: "closed" },
    { code: `RC-${year}-ANNUAL`, name: `Annual review ${year}`, start: `${year}-01-01`, end: `${year}-12-31`, status: "open" },
  ];
  const out: string[] = [];
  await inTenantTx(ctx, async (db) => {
    const q = async (label: string, sql: string, params: unknown[] = []) => { try { out.push(`${label} ${(await db.query(sql, [ctx.tenantId, ...params])).rowCount}`); } catch (error) { throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`); } };
    await q("review cycles", `insert into review_cycles (id, tenant_id, attributes, created_at, updated_at)
      select ${uid("rc", "c.code")}, ${TU}, jsonb_build_object('code', c.code, 'name', c.name, 'title', c.name, 'status', c.status, 'period_start', c.s, 'period_end', c.e, 'source', 'volume_seed'), c.s::date, c.s::date
        from unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[]) c(code, name, s, e, status)
      where not exists (select 1 from review_cycles x where x.tenant_id = ${TU} and x.attributes->>'code' = c.code) on conflict do nothing`,
    [cycles.map((c) => c.code), cycles.map((c) => c.name), cycles.map((c) => c.start), cycles.map((c) => c.end), cycles.map((c) => c.status)]);

    const base = `
      with cyc as (select c.id, c.attributes->>'code' code, c.attributes->>'status' status, (c.attributes->>'period_start')::date ps, (c.attributes->>'period_end')::date pe
                     from review_cycles c where c.tenant_id = ${TU} and c.attributes->>'code' = any($2::text[])),
      emp as (select e.id, e.manager_employee_id mgr, e.joining_date,
                     (select max((oc.attributes->>'last_working_day')::date) from offboarding_cases oc join employments em on em.tenant_id = oc.tenant_id and em.id = oc.employment_id
                       where em.tenant_id = e.tenant_id and em.employee_id = e.id and oc.attributes->>'source' = 'volume_seed') lwd
                from employees e where e.tenant_id = ${TU}),
      part as (select cyc.id cid, cyc.code, cyc.status, emp.id eid, emp.mgr, (emp.id::text || cyc.code) k,
                      least(5, greatest(1, 1 + floor((${rnd("(emp.id::text || cyc.code)", 61)} + ${rnd("(emp.id::text || cyc.code)", 62)}) / 2 * 5)::int)) rating
                 from cyc cross join emp where emp.joining_date <= cyc.pe - ${ELIGIBLE_SERVICE_DAYS} and (emp.lwd is null or emp.lwd >= cyc.ps))`;
    const codes = cycles.map((c) => c.code);
    await q("review participants", `${base}
      insert into review_participants (id, tenant_id, employee_id, manager_employee_id, review_cycle_id, review_template_id, attributes, created_at, updated_at)
      select ${uid("rp", "p.k")}, ${TU}, p.eid, p.mgr, p.cid, (select t.id from review_templates t where t.tenant_id = ${TU} order by t.created_at limit 1),
             jsonb_build_object('status', case when p.status = 'closed' then 'completed' when ${rnd("p.k", 63)} < 0.4 then 'self_review' when ${rnd("p.k", 63)} < 0.7 then 'manager_review' else 'enrolled' end,
               'final_rating', case when p.status = 'closed' then p.rating end, 'cycle', p.code, 'source', 'volume_seed'),
             (select ps from cyc where cyc.id = p.cid)::timestamp, now()
        from part p where exists (select 1 from review_templates t where t.tenant_id = ${TU}) on conflict do nothing`, [codes]);

    await q("review responses", `${base},
      resp as (select p.*, r.rel from part p cross join lateral (values ('self'), ('manager')) r(rel))
      insert into review_responses (id, tenant_id, rater_employee_id, review_participant_id, attributes, created_at, updated_at)
      select ${uid("rr", "x.k || x.rel")}, ${TU}, case when x.rel = 'manager' then coalesce(x.mgr, x.eid) else x.eid end, ${uid("rp", "x.k")},
             jsonb_build_object('relationship', x.rel,
               'ratings', (select jsonb_object_agg(c, least(5, greatest(1, x.rating + (floor(${rnd("(x.k || x.rel || c)", 64)} * 3)::int - 1)))) from unnest($3::text[]) c),
               'summary', ($4::text[])[x.rating * 2 - 1 + (${rnd("(x.k || x.rel)", 65)} < 0.5)::int], 'source', 'volume_seed'),
             (select pe from cyc where cyc.id = x.cid)::timestamp - interval '20 days', (select pe from cyc where cyc.id = x.cid)::timestamp - interval '15 days'
        from resp x
       where exists (select 1 from review_participants rp where rp.tenant_id = ${TU} and rp.id = ${uid("rp", "x.k")})
         and ${rnd("(x.k || x.rel)", 66)} < case when x.status = 'closed' then ${CLOSED_COVERAGE} when x.rel = 'self' then ${OPEN_SELF_COVERAGE} else ${OPEN_MANAGER_COVERAGE} end
      on conflict do nothing`, [codes, [...COMPETENCIES], Object.values(SUMMARIES).flat()]);

    await q("performance reviews", `${base}
      insert into performance_reviews (id, tenant_id, employee_id, status, attributes, created_at, updated_at)
      select ${uid("pr", "p.k")}, ${T}, p.eid, 'completed', jsonb_build_object('code', 'PR-' || p.code || '-' || left(p.eid::text, 8), 'cycle', p.code, 'rating', p.rating,
               'manager_comment', ($3::text[])[p.rating * 2 - 1], 'source', 'volume_seed'), (select pe from cyc where cyc.id = p.cid)::timestamp, (select pe from cyc where cyc.id = p.cid)::timestamp
        from part p where p.status = 'closed' and ${rnd("p.k", 67)} < ${CLOSED_COVERAGE} on conflict do nothing`, [codes, Object.values(SUMMARIES).flat()]);

    // Goals: current-year goal cycle, department objectives (parents) and individual objectives with key results.
    const gcode = `GC-${year}`;
    await q("goal cycle", `insert into goal_cycles (id, tenant_id, attributes, created_at, updated_at)
      select ${uid("gc", "$2::text")}, ${TU}, jsonb_build_object('code', $2::text, 'name', 'Goals ' || $3::text, 'title', 'Goals ' || $3::text, 'status', 'open', 'source', 'volume_seed'), $4::date, $4::date
       where not exists (select 1 from goal_cycles x where x.tenant_id = ${TU} and x.attributes->>'code' = $2::text) on conflict do nothing`, [gcode, String(year), `${year}-01-01`]);
    const gc = `(select id from goal_cycles where tenant_id = ${TU} and attributes->>'code' = $2::text limit 1)`;
    await q("department objectives", `insert into objectives (id, tenant_id, goal_cycle_id, owner_department_id, attributes, created_at, updated_at)
      select ${uid("od", "d.id::text || g.i")}, ${TU}, ${gc}, d.id,
             jsonb_build_object('title', ($3::text[])[1 + (floor(${rnd("d.id::text", 71)} * 4)::int + g.i) % 4], 'status', 'active', 'level', 'department', 'department', d.attributes->>'code',
               'progress_pct', round((extract(doy from $4::date) / 365.0 * (70 + 40 * ${rnd("(d.id::text || g.i)", 72)}))::numeric), 'weight_pct', 50, 'source', 'volume_seed'), ($5::date)::timestamp, ($5::date)::timestamp
        from departments d cross join generate_series(0, 1) g(i)
       where d.tenant_id = ${TU} and ${gc} is not null and exists (select 1 from employees e where e.tenant_id = ${TU} and e.department = d.attributes->>'code')
      on conflict do nothing`, [gcode, [...DEPARTMENT_OBJECTIVES], ctx.today, `${year}-01-15`]);
    await q("individual objectives", `insert into objectives (id, tenant_id, goal_cycle_id, owner_employee_id, parent_objective_id, attributes, created_at, updated_at)
      select ${uid("oi", "e.id::text || g.i")}, ${TU}, ${gc}, e.id,
             (select o.id from objectives o join departments d on d.id = o.owner_department_id where o.tenant_id = ${TU} and o.goal_cycle_id = ${gc} and d.attributes->>'code' = e.department order by o.created_at, o.id offset floor(${rnd("(e.id::text || g.i)", 73)} * 2)::int limit 1),
             jsonb_build_object('title', ($3::text[])[1 + (floor(${rnd("e.id::text", 74)} * 6)::int + g.i) % 6], 'status', case when ${rnd("(e.id::text || g.i)", 75)} < 0.08 then 'at_risk' else 'active' end, 'level', 'individual',
               'progress_pct', round(least(100, extract(doy from $4::date) / 365.0 * (60 + 60 * ${rnd("(e.id::text || g.i)", 76)}))::numeric), 'weight_pct', 100 / n.n, 'source', 'volume_seed'),
             ($5::date + floor(${rnd("e.id::text", 77)} * 20)::int)::timestamp, ($5::date + floor(${rnd("e.id::text", 77)} * 20)::int)::timestamp
        from employees e cross join lateral (select 2 + floor(${rnd("e.id::text", 78)} * 2)::int n) n cross join lateral generate_series(0, n.n - 1) g(i)
       where e.tenant_id = ${TU} and e.joining_date < ($5::date) and ${gc} is not null
      on conflict do nothing`, [gcode, [...INDIVIDUAL_OBJECTIVES], ctx.today, `${year}-01-20`]);
    await q("key results", `insert into key_results (id, tenant_id, objective_id, owner_employee_id, attributes, created_at, updated_at)
      select ${uid("kr", "o.id::text || g.i")}, ${TU}, o.id, o.owner_employee_id,
             jsonb_build_object('title', ($3::text[])[1 + g.i], 'unit', ($4::text[])[1 + g.i], 'target', ($5::int[])[1 + g.i],
               'current', round((($5::int[])[1 + g.i] * (o.attributes->>'progress_pct')::numeric / 100) * (0.85 + 0.3 * ${rnd("(o.id::text || g.i)", 79)}), 1),
               'weight_pct', 100 / k.k, 'source', 'volume_seed'), o.created_at, o.created_at
        from objectives o cross join lateral (select 2 + floor(${rnd("o.id::text", 80)} * 2)::int k) k cross join lateral generate_series(0, k.k - 1) g(i)
       where o.tenant_id = ${TU} and o.goal_cycle_id = ${gc} and o.attributes->>'level' = 'individual' and o.attributes->>'source' = 'volume_seed'
      on conflict do nothing`, [gcode, [...KEY_RESULT_TITLES], [...KEY_RESULT_UNITS], [...KEY_RESULT_TARGETS]]);
  });
  return out.join(", ");
}
