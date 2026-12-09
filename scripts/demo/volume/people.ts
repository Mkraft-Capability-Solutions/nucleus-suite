/** Volume phase, people: memberships for existing platform users and the exit pipeline (5 quarters of leavers). */
import { computeFnfFigures } from "../../../src/server/fnf/service";
import { addDays, chunks, knob, daysBetween, dow, inTenantTx, pickOf, rngFor, rnd, T, TU, uid, type Ctx } from "./core";

/** Role template given to an existing platform user by the local part of its address (least privilege otherwise). */
export const ROLE_BY_LOCAL_PART: Readonly<Record<string, string>> = {
  hr: "hr-admin", payroll: "payroll-admin", finance: "finance-approver", admin: "hr-manager", manager: "manager",
  auditor: "auditor", timeoffice: "time-office", it: "it-admin", assets: "asset-admin",
};
const DEFAULT_ROLE = "employee";
/** Target yearly attrition (share of headcount); the leaver count is this rate over the five-quarter window. */
export const DEFAULT_ATTRITION_RATE = 0.1;
export const ATTRITION_RATE = knob("ATTRITION_RATE", DEFAULT_ATTRITION_RATE);
const SERVING_NOTICE = 3;
const EXIT_REASONS = ["Better career opportunity", "Higher studies", "Relocation", "Compensation", "Work-life balance", "Career change", "Health or family reasons", "Return from remote role"] as const;
const SENTIMENTS = ["positive", "neutral", "mixed", "negative"] as const;
const CLEARANCE: ReadonlyArray<{ owner: string; item: string; blocking: boolean }> = [
  { owner: "it", item: "Laptop and access cards returned", blocking: true },
  { owner: "payroll", item: "Loans and advances reconciled", blocking: true },
  { owner: "facilities", item: "Locker and parking released", blocking: false },
  { owner: "hr", item: "Knowledge handover signed off", blocking: true },
];
const NOTICE_BY_LEVEL = (level: number): number => (level >= 6 ? 90 : level >= 4 ? 60 : 30);

export async function memberships(ctx: Ctx): Promise<string> {
  return inTenantTx(ctx, async (db) => {
    const roles = Object.entries(ROLE_BY_LOCAL_PART);
    const created = await db.query(`
      with candidates as (
        select u.id user_id, lower(u.email) email, split_part(lower(u.email), '@', 1) lp from "user" u
         where coalesce(u.status, 'active') = 'active' and lower(u.email) like '%@' || $2::text
           and not exists (select 1 from memberships m where m.tenant_id = ${TU} and m.user_id = u.id)),
      mapped as (select c.*, coalesce(r.role, '${DEFAULT_ROLE}') role from candidates c left join unnest($3::text[], $4::text[]) r(lp, role) on r.lp = c.lp)
      insert into memberships (id, tenant_id, user_id, role, status, employee_id)
      select ${uid("mb", "mapped.user_id")}, ${TU}, mapped.user_id, mapped.role, 'active',
             (select e.id from employees e where e.tenant_id = ${TU} and lower(e.work_email) = mapped.email limit 1)
        from mapped where exists (select 1 from roles r where r.tenant_id = ${TU} and r.code = mapped.role)
      on conflict do nothing`, [ctx.tenantId, ctx.emailDomain, roles.map(([k]) => k), roles.map(([, v]) => v)]);
    // Existing mailboxes (payroll@, finance@, hr@ ...) that only hold the self-service role get the functional template for their mailbox as an additional role.
    // Role changes need the owner's approval: only with --grant-functional-roles.
    const functional = !ctx.grantFunctionalRoles ? { rowCount: 0 } : await db.query(`insert into membership_roles (tenant_id, membership_id, role_id)
       select m.tenant_id, m.id, r.id from memberships m join "user" u on u.id = m.user_id
         join unnest($2::text[], $3::text[]) f(lp, role) on f.lp = split_part(lower(u.email), '@', 1)
         join roles r on r.tenant_id = m.tenant_id and r.code = f.role
        where m.tenant_id = ${TU} and m.status = 'active' and m.role = '${DEFAULT_ROLE}' and lower(u.email) like '%@' || $4::text
          and not exists (select 1 from membership_roles x where x.tenant_id = m.tenant_id and x.membership_id = m.id and x.role_id = r.id and x.revoked_at is null)
       on conflict do nothing`, [ctx.tenantId, roles.map(([k]) => k), roles.map(([, v]) => v), ctx.emailDomain]);
    const linked = await db.query(`update memberships m set employee_id = e.id, updated_at = now() from employees e, "user" u
       where m.tenant_id = ${TU} and m.employee_id is null and u.id = m.user_id and e.tenant_id = m.tenant_id and lower(e.work_email) = lower(u.email)`, [ctx.tenantId]);
    const granted = await db.query(`insert into membership_roles (tenant_id, membership_id, role_id)
       select m.tenant_id, m.id, r.id from memberships m join roles r on r.tenant_id = m.tenant_id and r.code = m.role
        where m.tenant_id = ${TU} and m.status = 'active'
          and not exists (select 1 from membership_roles x where x.tenant_id = m.tenant_id and x.membership_id = m.id and x.revoked_at is null)
       on conflict do nothing`, [ctx.tenantId]);
    return `${created.rowCount} membership(s), ${granted.rowCount} role grant(s), ${functional.rowCount} functional role grant(s), ${linked.rowCount} employee link(s)`;
  });
}

type Pick = { id: string; code: string; name: string; department: string; level: number; joining: string; legal_entity_id: string | null; basic: string; el: string | null };

/** Creates the exit records for the leavers (cases, clearance, interviews, settlements). Employee status is applied by `applyExitStatus`. */
export async function exits(ctx: Ctx): Promise<string> {
  const plan = await inTenantTx(ctx, async (db) => {
    const head = (await db.query<{ n: number; have: number }>(`select (select count(*) from employees where tenant_id = ${TU})::int n,
      (select count(*) from offboarding_cases where tenant_id = ${TU} and attributes->>'source' = 'volume_seed')::int have`, [ctx.tenantId])).rows[0]!;
    const target = Math.round(head.n * ATTRITION_RATE * (ctx.quarters.length / 4));
    const need = target - head.have;
    if (need <= 0) return { picks: [] as Pick[], have: head.have, target };
    const picks = (await db.query<Pick>(`select e.id::text, e.employee_code code, trim(e.first_name || ' ' || e.last_name) name, e.department, coalesce(e.designation_level, 1) "level",
          e.joining_date::text joining, e.legal_entity_id::text, coalesce(e.basic_salary_minor, 0)::text basic,
          (select b.balance::text from leave_balances b where b.tenant_id = e.tenant_id and b.employee_id = e.id and b.leave_type = 'EL' limit 1) el
        from employees e
       where e.tenant_id = ${TU}
         and not exists (select 1 from memberships m where m.tenant_id = e.tenant_id and m.employee_id = e.id)
         and not exists (select 1 from employees x where x.tenant_id = e.tenant_id and x.manager_employee_id = e.id)
         and not exists (select 1 from employments em join offboarding_cases oc on oc.tenant_id = em.tenant_id and oc.employment_id = em.id where em.tenant_id = e.tenant_id and em.employee_id = e.id)
         and e.joining_date <= ($2::date - 90)
       order by ${rnd("e.id::text", 11)} limit $3`, [ctx.tenantId, ctx.attritionStart, need])).rows;
    return { picks, have: head.have, target };
  });
  if (!plan.picks.length) return `${plan.have} of ${plan.target} exit cases already present`;

  const records = plan.picks.map((p, i) => {
    const k = plan.have + i + 1;
    const r = rngFor(`${ctx.tenantId}:exit:${p.id}`);
    const notice = NOTICE_BY_LEVEL(p.level);
    const serving = k <= SERVING_NOTICE;
    let lwd: string;
    if (serving) lwd = addDays(ctx.today, 7 + Math.floor(r() * 50));
    else {
      const q = ctx.quarters[(k - 1) % ctx.quarters.length]!;
      lwd = addDays(q.start, Math.floor(r() * Math.max(1, daysBetween(q.start, q.end) - 1)));
    }
    if (dow(lwd) === 0) lwd = addDays(lwd, -1);
    const earliest = addDays(p.joining, 90);
    if (lwd < earliest) lwd = earliest;
    let resigned = addDays(lwd, -notice);
    if (resigned < addDays(p.joining, 30)) resigned = addDays(p.joining, 30);
    const completed = lwd <= ctx.today;
    const figures = computeFnfFigures({ joiningDate: p.joining, exitDate: lwd, basicMonthlyMinor: p.basic, elBalanceDays: p.el, noticePeriodDays: notice, daysServed: Math.max(0, Math.min(notice, daysBetween(resigned, lwd))), travelAdvanceMinor: 0 });
    return {
      eid: p.id, code: p.code, name: p.name, dept: p.department, le: p.legal_entity_id, jd: p.joining, lwd, resigned, notice, completed,
      reason: pickOf(EXIT_REASONS, r()), sentiment: pickOf(SENTIMENTS, r()), interview: completed && r() < 0.85,
      paid: completed && lwd <= addDays(ctx.today, -30), fnf: figures, cleared: serving ? Math.floor(r() * 3) : CLEARANCE.length,
    };
  });

  let cases = 0;
  for (const part of chunks(records, 50)) {
    cases += await inTenantTx(ctx, async (db) => {
      const json = JSON.stringify(part);
      const rec = `jsonb_to_recordset($2::jsonb) as p(eid uuid, code text, name text, dept text, le uuid, jd date, lwd date, resigned date, notice int, completed boolean, reason text, sentiment text, interview boolean, paid boolean, fnf jsonb, cleared int)`;
      await db.query(`insert into employments (id, tenant_id, employee_id, legal_entity_id, worker_category_id, attributes, created_at, updated_at)
        select ${uid("emp", "p.eid::text")}, ${TU}, p.eid, coalesce(p.le, (select id from legal_entities where tenant_id = ${TU} order by created_at limit 1)),
               (select id from worker_categories where tenant_id = ${TU} order by (attributes->>'code' = 'WC-STAFF') desc, created_at limit 1),
               jsonb_build_object('status', case when p.completed then 'ended' else 'active' end, 'contractType', 'permanent', 'effectiveFrom', p.jd, 'endDate', p.lwd, 'source', 'volume_seed'), p.jd, now()
          from ${rec} where not exists (select 1 from employments em where em.tenant_id = ${TU} and em.employee_id = p.eid)
        on conflict do nothing`, [ctx.tenantId, json]);
      await db.query(`insert into lifecycle_events (id, tenant_id, employee_id, attributes, created_at, updated_at)
        select ${uid("le", "p.eid::text")}, ${TU}, p.eid, jsonb_build_object('kind', 'exit_notice', 'reason', p.reason, 'last_working_date', p.lwd, 'resigned_on', p.resigned, 'source', 'volume_seed'), p.resigned, p.resigned
          from ${rec} on conflict do nothing`, [ctx.tenantId, json]);
      const oc = await db.query(`insert into offboarding_cases (id, tenant_id, employment_id, lifecycle_event_id, attributes, created_at, updated_at)
        select ${uid("oc", "p.eid::text")}, ${TU}, (select em.id from employments em where em.tenant_id = ${TU} and em.employee_id = p.eid order by em.created_at limit 1), ${uid("le", "p.eid::text")},
               jsonb_build_object('code', 'OC-' || p.code, 'name', 'Offboarding - ' || p.name, 'title', 'Offboarding - ' || p.name, 'source', 'volume_seed',
                 'status', case when p.completed then 'settled' else 'clearance_active' end, 'resigned_on', p.resigned, 'last_working_day', p.lwd, 'notice_days', p.notice,
                 'reason', p.reason, 'separation_type', 'resignation', 'department', p.dept, 'employeeCode', p.code,
                 'ff_state', case when p.paid then 'paid' when p.completed then 'ready' else 'pending' end, 'effectiveFrom', p.lwd), p.resigned, case when p.completed then p.lwd else p.resigned end
          from ${rec} on conflict do nothing`, [ctx.tenantId, json]);
      await db.query(`insert into clearance_items (id, tenant_id, offboarding_case_id, attributes, created_at, updated_at)
        select ${uid("ci", "p.eid::text || c.owner")}, ${TU}, ${uid("oc", "p.eid::text")},
               jsonb_build_object('owner', c.owner, 'item_name', c.item, 'blocking', c.blocking, 'source', 'volume_seed',
                 'status', case when c.ord <= p.cleared then 'cleared' else 'pending' end,
                 'cleared_on', case when c.ord <= p.cleared then to_char(least(p.lwd, p.resigned + (c.ord * 3)::int), 'YYYY-MM-DD') end), p.resigned, p.resigned
          from ${rec}, unnest($3::text[], $4::text[], $5::boolean[]) with ordinality c(owner, item, blocking, ord)
          on conflict do nothing`, [ctx.tenantId, json, CLEARANCE.map((c) => c.owner), CLEARANCE.map((c) => c.item), CLEARANCE.map((c) => c.blocking)]);
      await db.query(`insert into exit_interviews (id, tenant_id, offboarding_case_id, attributes, created_at, updated_at)
        select ${uid("ei", "p.eid::text")}, ${TU}, ${uid("oc", "p.eid::text")},
               jsonb_build_object('code', 'EI-' || p.code, 'name', 'Exit interview - ' || p.name, 'title', 'Exit interview - ' || p.name, 'source', 'volume_seed', 'status', 'completed',
                 'conducted_on', p.lwd - 2, 'primary_reason', p.reason, 'sentiment', p.sentiment, 'would_recommend', p.sentiment in ('positive', 'neutral'), 'effectiveFrom', p.lwd),
               p.lwd - 2, p.lwd - 2
          from ${rec} where p.interview on conflict do nothing`, [ctx.tenantId, json]);
      await db.query(`insert into full_final_settlements (id, tenant_id, employment_id, offboarding_case_id, attributes, created_at, updated_at)
        select ${uid("ffs", "p.eid::text")}, ${TU}, (select em.id from employments em where em.tenant_id = ${TU} and em.employee_id = p.eid order by em.created_at limit 1), ${uid("oc", "p.eid::text")},
               jsonb_build_object('code', 'FFS-' || p.code, 'name', 'Settlement - ' || p.name, 'title', 'Settlement - ' || p.name, 'source', 'volume_seed', 'rule', 'in-pay/v1',
                 'status', case when p.paid then 'paid' else 'ready' end,
                 'lines', jsonb_build_array(jsonb_build_object('code', 'gratuity', 'amount_minor', p.fnf->'gratuityMinor'), jsonb_build_object('code', 'el_encashment', 'amount_minor', p.fnf->'elEncashmentMinor'),
                   jsonb_build_object('code', 'notice_recovery', 'amount_minor', -(p.fnf->>'noticeDeductionMinor')::bigint), jsonb_build_object('code', 'net_payable', 'amount_minor', p.fnf->'netPayableMinor')),
                 'net_payable_minor', p.fnf->'netPayableMinor', 'effectiveFrom', p.lwd), p.lwd, p.lwd
          from ${rec} where p.completed on conflict do nothing`, [ctx.tenantId, json]);
      await db.query(`insert into fnf_settlements (id, tenant_id, employee_id, exit_date, status, attributes, department_clearances, payment_ref, disbursed_at, created_at, updated_at)
        select ${uid("fnf", "p.eid::text")}, ${TU}, p.eid, p.lwd, case when p.paid then 'paid' when p.completed then 'approved' else 'pending' end,
               jsonb_build_object('tenure_years', p.fnf->'tenureYears', 'completed_service_years', p.fnf->'completedYears', 'gratuity_minor', p.fnf->'gratuityMinor',
                 'el_encashment_minor', p.fnf->'elEncashmentMinor', 'notice_deduction_minor', p.fnf->'noticeDeductionMinor', 'travel_advance_deduction_minor', 0,
                 'net_payable_minor', p.fnf->'netPayableMinor', 'employee_name', p.name, 'employee_code', p.code, 'source', 'volume_seed'),
               (select jsonb_object_agg(d, jsonb_build_object('status', case when p.completed then 'cleared' else 'pending' end, 'remarks', null, 'verified_at', case when p.completed then p.lwd end, 'verified_by', null)) from unnest(array['hr','it','finance','admin']) d),
               case when p.paid then 'FNF-' || p.code end, case when p.paid then p.lwd + 15 end, p.lwd, p.lwd
          from ${rec} where p.completed and not exists (select 1 from fnf_settlements f where f.tenant_id = ${TU} and f.employee_id = p.eid)
        on conflict do nothing`, [ctx.tenantId, json]);
      return oc.rowCount ?? 0;
    });
  }
  return `${cases} exit case(s) created (${plan.have + cases} of ${plan.target}); ${records.filter((r) => !r.completed).length} serving notice`;
}

/** Sets employee status from the exit cases as of a date: last working day before it means separated, otherwise active. */
export async function applyExitStatus(ctx: Ctx, asOf: string): Promise<number> {
  return inTenantTx(ctx, async (db) => (await db.query(`
    update employees e set status = case when x.lwd < $2::date then 'separated' else 'active' end, updated_at = now()
      from (select em.employee_id, (oc.attributes->>'last_working_day')::date lwd from offboarding_cases oc
              join employments em on em.tenant_id = oc.tenant_id and em.id = oc.employment_id
             where oc.tenant_id = ${TU} and oc.attributes->>'source' = 'volume_seed') x
     where e.tenant_id = ${TU} and e.id = x.employee_id
       and e.status is distinct from (case when x.lwd < $2::date then 'separated' else 'active' end)`, [ctx.tenantId, asOf])).rowCount ?? 0);
}

export { T };
