/** Volume phase, leave: requests with day rows and approvals, ledger credits/debits and the balance snapshot derived from the ledger. */
import { inTenantTx, rnd, TU, uid, type Ctx } from "./core";

/** Leave types the generator books, in the order of each employee's yearly slots; lengths in days are [min, spread]. */
const SLOT_TYPES = ["CL", "EL", "SL", "CL", "EL", "CL"] as const;
const LENGTH: Readonly<Record<string, readonly [number, number]>> = { CL: [1, 2], EL: [2, 4], SL: [1, 3] };
const SLOTS_MIN = 3;
const SLOTS_SPREAD = 4;
const REASONS: Readonly<Record<string, readonly string[]>> = {
  CL: ["Personal work", "Family function", "Bank and government work", "Child school event"],
  EL: ["Family vacation", "Travel", "Wedding in the family", "Festival break", "Rest and recovery"],
  SL: ["Fever and cold", "Medical appointment", "Recovering from illness", "Dental treatment"],
};
const FUTURE_DAYS = 30;
const APPROVED_SHARE = 0.91;
const LEVEL_TWO_FROM_DAYS = 4;

const HOLIDAY = (d: string) => `exists (select 1 from holidays h where h.tenant_id = ${TU} and h.attributes->>'holiday_date' = to_char(${d}, 'YYYY-MM-DD'))`;

export async function leave(ctx: Ctx): Promise<string> {
  const out: string[] = [];
  await inTenantTx(ctx, async (db) => {
    const q = async (label: string, sql: string, params: unknown[]) => { out.push(`${label} ${(await db.query(sql, [ctx.tenantId, ...params])).rowCount}`); };
    const lastDay = `($3::date + ${FUTURE_DAYS})`;
    await q("requests", `
      insert into leave_requests (id, tenant_id, employee_id, leave_type, starts_on, ends_on, requested_days, status, reason, created_at, updated_at, leave_type_id, attributes)
      select ${uid("lr", "z.eid::text || ':' || z.n")}, ${TU}, z.eid, z.code, z.starts_on, z.ends_on, z.days,
             case when z.starts_on > $3::date then 'pending' when ${rnd("z.eid::text || z.n", 23)} < ${APPROVED_SHARE} then 'approved' else 'rejected' end,
             (case z.code when 'CL' then $4::text[] when 'EL' then $5::text[] else $6::text[] end)[1 + floor(${rnd("z.eid::text || z.n", 24)} * 4)::int % 4],
             (z.starts_on - (2 + floor(${rnd("z.eid::text || z.n", 25)} * 10)::int))::timestamp + interval '10 hours', (z.starts_on - 1)::timestamp,
             z.type_id, jsonb_build_object('source', 'volume_seed', 'slot', z.n)
        from (
          select s.*, (select count(*) from generate_series(s.starts_on, s.ends_on, interval '1 day') d where extract(dow from d) <> 0 and not ${HOLIDAY("d")})::numeric days
            from (
              select e.id eid, e.n, e.code, e.type_id, e.lwd, e.joining_date, e.st starts_on, (e.st + e.len - 1) ends_on
                from (
                  select b.*, case when extract(dow from b.raw) = 0 then b.raw + 1 else b.raw end st
                    from (
                      select e.id, e.joining_date, coalesce(lw.lwd, 'infinity'::date) lwd, n.n, t.code, t.id type_id, k.len, k.width,
                             ($2::date + (n.n - 1) * k.width + floor(${rnd("e.id::text || n.n", 22)} * greatest(1, k.width - k.len - 1))::int) raw
                        from employees e
                        left join lateral (select max((oc.attributes->>'last_working_day')::date) lwd from offboarding_cases oc join employments em on em.tenant_id = oc.tenant_id and em.id = oc.employment_id
                                            where em.tenant_id = e.tenant_id and em.employee_id = e.id) lw on true
                        cross join lateral (select (${SLOTS_MIN} + floor(${rnd("e.id::text", 21)} * ${SLOTS_SPREAD})::int) slots) sl
                        cross join lateral generate_series(1, sl.slots) n(n)
                        cross join lateral (select (array['${SLOT_TYPES.join("','")}'])[n.n] code) c
                        join (select lt.id, lt.attributes->>'code' code from leave_types lt where lt.tenant_id = ${TU}) t on t.code = c.code
                        cross join lateral (select case c.code when 'CL' then ${LENGTH.CL![0]} + (${rnd("e.id::text || n.n", 26)} < 0.25)::int
                                                              when 'EL' then ${LENGTH.EL![0]} + floor(${rnd("e.id::text || n.n", 26)} * ${LENGTH.EL![1]})::int
                                                              else ${LENGTH.SL![0]} + floor(${rnd("e.id::text || n.n", 26)} * ${LENGTH.SL![1]})::int end len,
                                                   greatest(5, (${lastDay} - $2::date) / sl.slots) width) k
                       where e.tenant_id = ${TU}) b) e
               where e.st >= e.joining_date + 30 and e.st <= e.lwd and e.st <= ${lastDay}) s) z
       where z.days > 0 and not exists (select 1 from leave_requests x where x.tenant_id = ${TU} and x.employee_id = z.eid and x.status in ('approved', 'pending')
               and x.starts_on <= z.ends_on and x.ends_on >= z.starts_on and x.id <> ${uid("lr", "z.eid::text || ':' || z.n")})
      on conflict do nothing`, [ctx.windowStart, ctx.today, REASONS.CL, REASONS.EL, REASONS.SL]);

    await q("day rows", `
      insert into leave_request_days (id, tenant_id, leave_request_id, attributes, created_at, updated_at)
      select ${uid("lrd", "lr.id::text || d::date")}, ${TU}, lr.id,
             jsonb_build_object('leave_date', to_char(d, 'YYYY-MM-DD'), 'day_fraction', 1, 'leave_type', lr.leave_type, 'status', lr.status, 'source', 'volume_seed'), lr.created_at, lr.created_at
        from leave_requests lr cross join lateral generate_series(lr.starts_on, lr.ends_on, interval '1 day') d
       where lr.tenant_id = ${TU} and lr.starts_on >= $2::date and extract(dow from d) <> 0 and not ${HOLIDAY("d")}
         and not exists (select 1 from leave_request_days x where x.tenant_id = lr.tenant_id and x.leave_request_id = lr.id)
      on conflict do nothing`, [ctx.windowStart]);

    await q("approvals", `
      with approvers as (
        select array_agg(m.user_id order by m.user_id) ids from memberships m join roles r on r.tenant_id = m.tenant_id and r.code = m.role
         where m.tenant_id = ${TU} and m.status = 'active' and r.code in ('owner', 'hr-admin', 'hr-manager', 'manager')),
      levels as (select lr.*, lv.level, lv.ord from leave_requests lr cross join lateral (values ('Level 1', 1), ('Level 2', 2)) lv(level, ord)
                  where lr.tenant_id = ${TU} and lr.starts_on >= $2::date and (lv.ord = 1 or lr.requested_days >= ${LEVEL_TWO_FROM_DAYS}))
      insert into leave_approvals (id, tenant_id, leave_request_id, level, approver_user_id, status, decided_at, comment, created_at, updated_at)
      select ${uid("la", "l.id::text || l.level")}, ${TU}, l.id, l.level, a.ids[1 + floor(${rnd("l.id::text || l.level", 27)} * array_length(a.ids, 1))::int % array_length(a.ids, 1)],
             case when l.status = 'rejected' and l.ord = 1 then 'rejected' when l.status = 'pending' then 'pending' when l.status = 'rejected' then 'pending' else 'approved' end,
             case when l.status = 'pending' or (l.status = 'rejected' and l.ord = 2) then null else l.created_at + interval '1 day' + ${rnd("l.id::text", 28)} * interval '20 hours' end,
             case when l.status = 'rejected' and l.ord = 1 then 'Team commitments in this period' end, l.created_at, l.created_at
        from levels l cross join approvers a where a.ids is not null
      on conflict do nothing`, [ctx.windowStart]);

    // Ledger: yearly credits (pro-rated in the joining year), debits per approved request, year-end carry-forward / lapse as balanced debit+credit pairs.
    await q("ledger", `
      with types as (select lt.id type_id, lt.attributes->>'code' code, coalesce((lt.attributes->>'annual_days')::numeric, 0) annual, coalesce((lt.attributes->>'carry_forward_max')::numeric, 0) cf
                       from leave_types lt where lt.tenant_id = ${TU} and lt.attributes->>'code' in ('EL', 'CL', 'SL')),
      yrs as (select y::int yr from generate_series(extract(year from $2::date)::int, extract(year from $3::date)::int) y),
      emp as (select e.id, e.joining_date from employees e where e.tenant_id = ${TU}),
      credit as (
        select e.id eid, t.type_id, t.code, t.cf, y.yr, case when extract(year from e.joining_date) < y.yr then t.annual
                 else round(t.annual * (13 - extract(month from e.joining_date)) / 12 * 2) / 2 end days
          from emp e cross join types t cross join yrs y where extract(year from e.joining_date) <= y.yr),
      used as (select lr.employee_id eid, lr.leave_type code, extract(year from lr.starts_on)::int yr, sum(lr.requested_days) days
                 from leave_requests lr where lr.tenant_id = ${TU} and lr.status = 'approved' and lr.starts_on <= $3::date group by 1, 2, 3),
      rem as (select c.*, greatest(0, c.days - coalesce(u.days, 0)) left_over from credit c left join used u on u.eid = c.eid and u.code = c.code and u.yr = c.yr),
      rows as (
        select 'c:' || c.eid || c.code || c.yr k, c.eid, c.type_id, c.code, 'credit' kind, c.days, make_date(c.yr, 1, 1) eff, 'annual_credit' src from credit c where c.days > 0
        union all
        select 'd:' || lr.id, lr.employee_id, lr.leave_type_id, lr.leave_type, 'debit', lr.requested_days, lr.starts_on, 'leave_request'
          from leave_requests lr where lr.tenant_id = ${TU} and lr.status = 'approved' and lr.starts_on <= $3::date and lr.starts_on >= $2::date
        union all
        select 'l:' || r.eid || r.code || r.yr, r.eid, r.type_id, r.code, 'debit', r.left_over - least(r.left_over, r.cf), make_date(r.yr, 12, 31), 'year_end_lapse'
          from rem r where r.yr < extract(year from $3::date)::int and r.left_over - least(r.left_over, r.cf) > 0
        union all
        select 'o:' || r.eid || r.code || r.yr, r.eid, r.type_id, r.code, 'debit', least(r.left_over, r.cf), make_date(r.yr, 12, 31), 'carry_forward_out'
          from rem r where r.yr < extract(year from $3::date)::int and least(r.left_over, r.cf) > 0
        union all
        select 'i:' || r.eid || r.code || r.yr, r.eid, r.type_id, r.code, 'credit', least(r.left_over, r.cf), make_date(r.yr + 1, 1, 1), 'carry_forward_in'
          from rem r where r.yr < extract(year from $3::date)::int and least(r.left_over, r.cf) > 0)
      insert into leave_ledger_entries (id, tenant_id, employee_id, leave_type_id, leave_request_id, attributes, created_at, updated_at)
      select ${uid("ll", "x.k")}, ${TU}, x.eid, x.type_id, case when x.k like 'd:%' then substr(x.k, 3)::uuid end,
             jsonb_build_object('kind', x.kind, 'days', x.days, 'leave_type', x.code, 'effective_date', to_char(x.eff, 'YYYY-MM-DD'), 'source', x.src), x.eff, x.eff
        from rows x where x.eff <= $3::date
      on conflict do nothing`, [ctx.windowStart, ctx.today]);

    await q("balances", `
      insert into leave_balances (id, tenant_id, employee_id, leave_type, balance, as_of_date, expires_at)
      select ${uid("lb", "s.eid::text || s.code")}, ${TU}, s.eid, s.code, greatest(0, s.bal), $2::date, make_date(extract(year from $2::date)::int, 12, 31)
        from (select l.employee_id eid, l.attributes->>'leave_type' code,
                     sum(case l.attributes->>'kind' when 'credit' then (l.attributes->>'days')::numeric when 'debit' then -(l.attributes->>'days')::numeric else 0 end) bal
                from leave_ledger_entries l where l.tenant_id = ${TU} and l.attributes->>'source' is not null
                 and (l.attributes->>'effective_date')::date >= make_date(extract(year from $2::date)::int, 1, 1)
               group by 1, 2) s
      on conflict (tenant_id, employee_id, leave_type) do update set balance = excluded.balance, as_of_date = excluded.as_of_date, expires_at = excluded.expires_at, updated_at = now()`, [ctx.today]);
  });
  return out.join(", ");
}
