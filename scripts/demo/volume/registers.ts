/**
 * Volume phase, registers: the last REGISTER_MONTHS months of operating records for every active employee in the registers the
 * other sections do not produce (gate passes, rest-day overtime, reimbursement claims, helpdesk tickets, salary advances,
 * leave encashment, weekly roster, policy acknowledgements, probation reviews, tax declarations, salary simulations) and the
 * monthly company-level controls (bank disbursement and payroll reconciliation per finalised run, statutory register), then the
 * internal job postings with their applicants and the statutory obligation calendar with deposited challans (ijp-dues.ts).
 *
 * Every row links to the employee's own parent rows of the same tenant (attendance entry, policy, enrollment, leave type,
 * pay period, payroll run); a table whose required parent does not exist is skipped and reported, never given an invented
 * parent. Attributes use the registry field keys (what the register screens read) and the registry state vocabulary.
 * Idempotent: ids derive from natural keys (`uid`), inserts are `on conflict do nothing`; decisions are seeded (`rnd`).
 *
 * Placeholder rows of earlier demo generators (attributes.demo = true with generic names such as "Gl mapping 1") are removed
 * from the registers this section refills, each table under a savepoint: a placeholder still referenced elsewhere stays.
 */
import { inTenantTx, knob, rnd, TU, uid, type Ctx } from "./core";
import { seedInternalMobility, seedStatutoryDues } from "./ijp-dues";

const REGISTER_MONTHS = knob("REGISTER_MONTHS", 3);

const GATE_REASONS = ["Bank visit", "Medical appointment", "Child school meeting", "Vehicle service", "Government office visit", "Client site visit"] as const;
const CLAIM_TYPES: ReadonlyArray<readonly [string, string, number]> = [
  ["fuel___conveyance", "Fuel and conveyance", 3200], ["telephone___internet", "Telephone and internet", 1500], ["medical", "Medical", 4500],
  ["books_and_periodicals", "Books and periodicals", 1800], ["travel", "Travel", 9500],
];
const VENDORS = ["Indian Oil Corporation", "Airtel Broadband", "Apollo Pharmacy", "Sapna Book House", "IndiGo Airlines", "Jio Fiber", "MedPlus", "Bharat Petroleum"] as const;
const HELPDESK: ReadonlyArray<readonly [string, string, string]> = [
  ["payroll", "payslip_query", "Clarification on deductions in my payslip"], ["attendance", "missing_punch", "Punch not recorded on the biometric device"],
  ["leave", "balance_query", "Earned leave balance looks lower than expected"], ["documents", "letter_request", "Request for an employment verification letter"],
  ["statutory___pf___esi", "uan_update", "UAN not linked to my PF account"], ["it", "laptop_issue", "Laptop battery replacement request"],
];
const ADVANCE_REASONS = ["Medical emergency in the family", "House rent deposit", "Child school admission fee", "Vehicle repair", "Wedding in the family"] as const;
const POLICIES: ReadonlyArray<readonly [string, string]> = [["POL-COC", "Code of conduct"], ["POL-POSH", "Prevention of sexual harassment policy"], ["POL-IT", "Information security and acceptable use policy"]];
const PROBATION_RATINGS = ["outstanding", "exceeds_expectations", "meets_expectations", "meets_expectations", "needs_improvement"] as const;
const DECLARATIONS: ReadonlyArray<readonly [string, number]> = [["80C", 150000], ["80D", 25000], ["HRA", 120000], ["24(b)", 200000]];
const STATUTORY_FORMS: ReadonlyArray<readonly [string, string, string]> = [["PF-ECR", "Central", "EPFO electronic challan cum return"], ["ESI-MC", "Central", "ESIC monthly contribution"], ["PT", "State", "Professional tax return"], ["TDS-24Q", "Central", "TDS return on salaries"]];
const BANKS = ["HDFC Bank H2H", "ICICI Bank CIB", "State Bank of India CMP"] as const;

/** Thrown at the end of a dry run so the whole section rolls back after reporting what it would write. */
class DryRun extends Error {}

export async function registers(ctx: Ctx): Promise<string> {
  const dryRun = process.env.NUCLEUS_SEED_REGISTERS_DRY_RUN === "1";
  const out: string[] = [];
  const months = Array.from({ length: REGISTER_MONTHS }, (_, i) => {
    const d = new Date(`${ctx.today.slice(0, 7)}-01T00:00:00Z`);
    d.setUTCMonth(d.getUTCMonth() - (REGISTER_MONTHS - 1 - i));
    return d.toISOString().slice(0, 7);
  });
  try { await inTenantTx(ctx, async (db) => {
    /** One step under a savepoint: a failure is reported and rolled back without losing the other registers. */
    const q = async (label: string, sql: string, params: unknown[] = []) => {
      await db.query("savepoint reg");
      try { out.push(`${label} ${(await db.query(sql, [ctx.tenantId, ...params])).rowCount}`); await db.query("release savepoint reg"); }
      catch (error) { await db.query("rollback to savepoint reg"); out.push(`${label} SKIPPED (${error instanceof Error ? error.message.slice(0, 90) : String(error)})`); }
    };
    // Active employees and, per month, the window they were employed in.
    const EMP_FROM = `from employees e cross join unnest($2::text[]) m(m)
      cross join lateral (select to_date(m.m || '-01', 'YYYY-MM-DD') ms, least((to_date(m.m || '-01', 'YYYY-MM-DD') + interval '1 month - 1 day')::date, $3::date) me) w`;
    const EMP_WHERE = `where e.tenant_id = ${TU} and e.status = 'active' and e.joining_date <= w.me`;
    const P = [months, ctx.today];

    // 0. Placeholders of the earlier generic generator in the registers refilled below.
    for (const table of ["gate_passes", "overtime_entries", "benefit_claims", "salary_advances", "leave_encashments", "helpdesk_tickets", "roster_schedule", "statutory_register",
      "disbursement_batches", "reconciliation_items", "wage_base_simulations"]) {
      await q(`placeholders removed from ${table}`, `delete from "${table}" where tenant_id::text = ($1::text) and attributes->>'demo' = 'true' and coalesce(attributes->>'source', '') <> 'volume_seed'`);
    }

    // 1. Gate passes: one per employee per month on a working day, within the 4 hours / two passes monthly entitlement.
    await q("gate passes", `
      insert into gate_passes (id, tenant_id, employee_id, gate_pass_policy_id, attributes, created_at, updated_at)
      select ${uid("gp", "e.id::text || m.m")}, ${TU}, e.id, gp.id,
             jsonb_build_object('code', 'GP-' || replace(m.m, '-', '') || '-' || e.employee_code, 'date', d.dt::text, 'from', s.f, 'to', to_char(s.f::time + (s.mins || ' minutes')::interval, 'HH24:MI'),
               'fromTime', s.f, 'toTime', to_char(s.f::time + (s.mins || ' minutes')::interval, 'HH24:MI'), 'minutes', s.mins,
               'type', case when ${rnd("(e.id::text || m.m || 'gt')", 301)} < 0.8 then 'Personal' else 'Official' end,
               'reason', ($4::text[])[1 + floor(${rnd("(e.id::text || m.m || 'gr')", 302)} * ${GATE_REASONS.length})::int],
               'status', case when d.dt > $3::date - 3 then 'Pending approval' when ${rnd("(e.id::text || m.m || 'gs')", 303)} < 0.08 then 'Rejected' else 'Credited' end,
               'source', 'volume_seed'),
             d.dt::timestamp + interval '9 hours', d.dt::timestamp + interval '9 hours'
        ${EMP_FROM.replace("from employees e", `from (select id from gate_pass_policies where tenant_id = ${TU} order by created_at limit 1) gp cross join employees e`)}
        cross join lateral (select (w.ms + (1 + floor(${rnd("(e.id::text || m.m || 'gd')", 304)} * 24))::int) day0) d0
        cross join lateral (select case extract(isodow from d0.day0) when 6 then d0.day0 - 1 when 7 then d0.day0 - 2 else d0.day0 end as dt) d
        cross join lateral (select to_char(time '11:00' + (floor(${rnd("(e.id::text || m.m || 'gf')", 305)} * 10) * 30 || ' minutes')::interval, 'HH24:MI') f,
                                   (30 + floor(${rnd("(e.id::text || m.m || 'gm')", 306)} * 4) * 30)::int mins) s
         ${EMP_WHERE} and d.dt between greatest(w.ms, e.joining_date) and w.me
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, [...P, [...GATE_REASONS]]);

    // 2. Rest-day overtime: one Saturday support session per employee per month. Working the rest day creates its own
    //    attendance entry (as the attendance module does for off-roster work); the overtime entry links to it.
    const OT_DAY = `cross join lateral (select (w.ms + ((6 - extract(isodow from w.ms)::int + 7) % 7) + 7 * floor(${rnd("(e.id::text || m.m || 'ow')", 310)} * 3)::int) as dt) sat`;
    await q("rest-day attendance entries", `
      insert into attendance_entries (id, tenant_id, attendance_policy_id, employee_id, attributes, created_at, updated_at)
      select ${uid("ote", "e.id::text || m.m")}, ${TU}, (select id from attendance_policies where tenant_id = ${TU} order by (attributes->>'code' = 'STD') desc, created_at limit 1), e.id,
             jsonb_build_object('date', sat.dt::text, 'day_type', 'rest_day', 'reason', 'Weekend production support', 'source', 'volume_seed'), sat.dt::timestamp, sat.dt::timestamp
        ${EMP_FROM} ${OT_DAY}
        ${EMP_WHERE} and sat.dt between greatest(w.ms, e.joining_date) and w.me
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, P);
    await q("overtime entries", `
      insert into overtime_entries (id, tenant_id, employee_id, attendance_entry_id, overtime_policy_id, earned_pay_period_id, paid_payroll_run_id, attributes, created_at, updated_at)
      select ${uid("ot", "e.id::text || m.m")}, ${TU}, e.id, ae.id, op.id,
             (select pp.id from pay_periods pp where pp.tenant_id = ${TU} and pp.attributes->>'period' = m.m order by pp.created_at limit 1),
             case when m.m < to_char($3::date, 'YYYY-MM') then (select pr.id from payroll_runs pr where pr.tenant_id = ${TU} and pr.period = m.m and pr.scope = 'regular' limit 1) end,
             jsonb_build_object('code', 'OT-' || replace(m.m, '-', '') || '-' || e.employee_code, 'date', sat.dt::text, 'attendanceDate', sat.dt::text, 'day_type', 'rest_day',
               'minutes', (60 + floor(${rnd("(e.id::text || m.m || 'om')", 311)} * 7) * 30)::int, 'multiplier', '2.0',
               'status', case when m.m = to_char($3::date, 'YYYY-MM') then 'Pending approval' else 'Paid' end, 'paid_after_salary', true, 'source', 'volume_seed'),
             sat.dt::timestamp + interval '20 hours', sat.dt::timestamp + interval '20 hours'
        ${EMP_FROM.replace("from employees e", `from (select id from overtime_policies where tenant_id = ${TU} order by created_at limit 1) op cross join employees e`)} ${OT_DAY}
        join attendance_entries ae on ae.id = ${uid("ote", "e.id::text || m.m")} and ae.tenant_id = ${TU}
        ${EMP_WHERE}
      on conflict do nothing`, P);

    // 3a. Every active employee is enrolled in the company's reimbursement plan (same plan, option and window as the
    //     existing enrollments), so each employee can claim; no plan is invented when the company has none.
    await q("benefit enrollments", `
      insert into benefit_enrollments (id, tenant_id, employee_id, benefit_plan_id, benefit_option_id, enrollment_window_id, attributes, created_at, updated_at)
      select ${uid("ben", "e.id::text || tpl.benefit_plan_id::text")}, ${TU}, e.id, tpl.benefit_plan_id, tpl.benefit_option_id, tpl.enrollment_window_id,
             jsonb_build_object('status', 'active', 'enrolled_on', greatest(e.joining_date, to_date(($2::text[])[1] || '-01', 'YYYY-MM-DD'))::text, 'source', 'volume_seed'),
             greatest(e.joining_date, to_date(($2::text[])[1] || '-01', 'YYYY-MM-DD'))::timestamp, greatest(e.joining_date, to_date(($2::text[])[1] || '-01', 'YYYY-MM-DD'))::timestamp
        from employees e
        cross join lateral (select b.benefit_plan_id, b.benefit_option_id, b.enrollment_window_id from benefit_enrollments b where b.tenant_id = ${TU} order by b.created_at limit 1) tpl
       where e.tenant_id = ${TU} and e.status = 'active' and $3::date is not null
         and not exists (select 1 from benefit_enrollments x where x.tenant_id = ${TU} and x.employee_id = e.id)
      on conflict do nothing`, P);

    // 3. Reimbursement claims: one per employee per month against the employee's own benefit enrollment.
    await q("reimbursement claims", `
      insert into benefit_claims (id, tenant_id, benefit_enrollment_id, attributes, created_at, updated_at)
      select ${uid("bc", "e.id::text || m.m")}, ${TU}, be.id,
             jsonb_build_object('code', 'RC-' || replace(m.m, '-', '') || '-' || e.employee_code, 'employee_id', e.id, 'claimType', c.k, 'claim_type_label', c.l,
               'expenseDate', (w.ms + 3 + floor(${rnd("(e.id::text || m.m || 'cd')", 321)} * 20)::int)::text,
               'amountClaimed', round(c.base * (0.6 + ${rnd("(e.id::text || m.m || 'ca')", 322)} * 0.8)), 'billNumber', 'INV/' || replace(m.m, '-', '') || '/' || lpad((abs(hashtext(e.id::text || m.m)) % 99999)::text, 5, '0'),
               'vendorName', ($4::text[])[1 + floor(${rnd("(e.id::text || m.m || 'cv')", 323)} * ${VENDORS.length})::int], 'description', c.l || ' expense for ' || to_char(w.ms, 'FMMonth YYYY'),
               'status', case when m.m = to_char($3::date, 'YYYY-MM') then 'Pending' when ${rnd("(e.id::text || m.m || 'cs')", 324)} < 0.1 then 'Closed' else 'Approved' end,
               'amountPassed', case when m.m = to_char($3::date, 'YYYY-MM') then null else round(c.base * (0.6 + ${rnd("(e.id::text || m.m || 'ca')", 322)} * 0.8)) end, 'source', 'volume_seed'),
             w.ms::timestamp + interval '25 days', w.ms::timestamp + interval '25 days'
        ${EMP_FROM}
        cross join lateral (select b.id from benefit_enrollments b where b.tenant_id = ${TU} and b.employee_id = e.id order by b.created_at limit 1) be
        cross join lateral (select * from unnest($5::text[], $6::text[], $7::int[]) with ordinality x(k, l, base, o) where x.o = 1 + floor(${rnd("(e.id::text || m.m || 'ct')", 325)} * ${CLAIM_TYPES.length})::int) c
        ${EMP_WHERE}
      on conflict do nothing`, [...P, [...VENDORS], CLAIM_TYPES.map((c) => c[0]), CLAIM_TYPES.map((c) => c[1]), CLAIM_TYPES.map((c) => c[2])]);

    // 4. Helpdesk tickets: one per employee per month.
    await q("helpdesk tickets", `
      insert into helpdesk_tickets (id, tenant_id, employee_id, status, attributes, created_at, updated_at)
      select ${uid("hd", "e.id::text || m.m")}, ${TU}, e.id, st.s,
             jsonb_build_object('code', 'HD-' || replace(m.m, '-', '') || '-' || e.employee_code, 'category', h.c, 'subCategory', h.sc, 'subject', h.subj,
               'description', h.subj || '. Raised by ' || e.first_name || ' ' || e.last_name || ' (' || e.employee_code || ').',
               'priority', case when ${rnd("(e.id::text || m.m || 'hp')", 331)} < 0.15 then 'high' else 'normal' end, 'isConfidential', false, 'status', st.s,
               'resolutionNote', case when st.s in ('resolved', 'closed') then 'Resolved by the HR operations desk' end,
               'question', h.subj, 'ticketSubject', h.subj, 'ticketDescription', h.subj, 'channel', 'Self-service portal', 'owner', 'HR operations desk', 'source', 'volume_seed'),
             w.ms::timestamp + interval '10 days', w.ms::timestamp + interval '12 days'
        ${EMP_FROM}
        cross join lateral (select * from unnest($4::text[], $5::text[], $6::text[]) with ordinality x(c, sc, subj, o) where x.o = 1 + floor(${rnd("(e.id::text || m.m || 'hc')", 332)} * ${HELPDESK.length})::int) h
        cross join lateral (select case when m.m = to_char($3::date, 'YYYY-MM') then 'in_progress' when ${rnd("(e.id::text || m.m || 'hs')", 333)} < 0.7 then 'closed' else 'resolved' end s) st
        ${EMP_WHERE}
      on conflict do nothing`, [...P, HELPDESK.map((h) => h[0]), HELPDESK.map((h) => h[1]), HELPDESK.map((h) => h[2])]);

    // 5. Salary advance: one request per employee in the window (month chosen per employee), recovered from the next run.
    await q("salary advances", `
      insert into salary_advances (id, tenant_id, employee_id, attributes, created_at, updated_at)
      select ${uid("sa", "e.id::text || m.m")}, ${TU}, e.id,
             jsonb_build_object('code', 'SA-' || replace(m.m, '-', '') || '-' || e.employee_code, 'amount', round(e.basic_salary_minor / 100.0 * 0.4),
               'reason', ($4::text[])[1 + floor(${rnd("(e.id::text || 'sr')", 341)} * ${ADVANCE_REASONS.length})::int], 'recoveryPeriod', to_char(w.ms + interval '1 month', 'YYYY-MM'),
               'instalments', 1 + floor(${rnd("(e.id::text || 'si')", 342)} * 3)::int, 'earnedToDate', round(e.basic_salary_minor / 100.0 * 0.6), 'advancesYtd', 1,
               'status', case when m.m = to_char($3::date, 'YYYY-MM') then 'Pending' when ${rnd("(e.id::text || 'ss')", 343)} < 0.1 then 'Closed' else 'Approved' end, 'source', 'volume_seed'),
             w.ms::timestamp + interval '6 days', w.ms::timestamp + interval '6 days'
        ${EMP_FROM}
        ${EMP_WHERE} and m.m = ($2::text[])[1 + (abs(hashtext(e.id::text)) % array_length($2::text[], 1))] and e.basic_salary_minor > 0
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, [...P, [...ADVANCE_REASONS]]);

    // 6. Leave encashment: one earned-leave encashment request per employee with a positive balance, in the latest month.
    await q("leave encashments", `
      insert into leave_encashments (id, tenant_id, employee_id, leave_type_id, attributes, created_at, updated_at)
      select ${uid("le", "e.id::text || $3::text")}, ${TU}, e.id, lt.id,
             jsonb_build_object('code', 'LE-' || to_char($3::date, 'YYYYMM') || '-' || e.employee_code, 'leaveType', 'earned_leave', 'currentBalance', bal.days,
               'daysToEncash', least(10, floor(bal.days / 2))::int, 'rateBasis', 'basic', 'estimatedAmount', round(e.basic_salary_minor / 100.0 / 30 * least(10, floor(bal.days / 2))),
               'reason', 'Year-end encashment of surplus earned leave', 'status', case when ${rnd("(e.id::text || 'ls')", 351)} < 0.5 then 'Approved' else 'Pending' end, 'source', 'volume_seed'),
             $3::date::timestamp, $3::date::timestamp
        from employees e
        cross join lateral (select l.id from leave_types l where l.tenant_id = ${TU} and l.attributes->>'code' = 'EL' limit 1) lt
        cross join lateral (select b.balance::numeric days from leave_balances b
                             where b.tenant_id = ${TU} and b.employee_id = e.id and b.leave_type = 'EL' order by b.as_of_date desc limit 1) bal
       where e.tenant_id = ${TU} and e.status = 'active' and bal.days >= 2 and e.basic_salary_minor > 0
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, P);

    // 7. Weekly roster: every employee, every week of the window, on the shift the attendance engine assigned most often.
    await q("roster weeks", `
      insert into roster_schedule (id, tenant_id, employee_id, status, start_time, end_time, attributes, created_at, updated_at)
      select ${uid("rs", "e.id::text || wk.w::text")}, ${TU}, e.id, case when wk.w + 6 < $3::date then 'Closed' else 'Active' end, sh.st, sh.en,
             jsonb_build_object('code', 'RS-' || to_char(wk.w, 'IYYY-IW') || '-' || e.employee_code, 'personId', e.id, 'employee', e.first_name || ' ' || e.last_name,
               'locationId', e.location, 'orgUnit', e.department, 'rosterDate', wk.w::text, 'periodFromPeriodTo', wk.w::text || ' - ' || (wk.w + 6)::text,
               'shiftCode', sh.code, 'dayTypeOverride', 'working_day', 'restDaysInWeek', 2, 'consecutiveDays', 5, 'publishStatus', 'published', 'source', 'volume_seed'),
             wk.w::timestamp - interval '3 days', wk.w::timestamp - interval '3 days'
        from employees e
        cross join generate_series(date_trunc('week', to_date(($2::text[])[1] || '-01', 'YYYY-MM-DD'))::date, $3::date, interval '7 days') wk0(w0)
        cross join lateral (select wk0.w0::date w) wk
        cross join lateral (select coalesce(s.code, 'GEN') code, coalesce(s.st, '09:30') st, coalesce(s.en, '18:30') en from (
            select a.assigned_shift code, sm.attributes->>'start' st, sm.attributes->>'end' en from attendance_days a
              left join shift_master sm on sm.tenant_id::text = ($1::text) and sm.attributes->>'code' = a.assigned_shift
             where a.tenant_id = ${TU} and a.employee_id = e.id and a.attendance_date between wk.w and wk.w + 6 and a.assigned_shift is not null
             group by 1, 2, 3 order by count(*) desc limit 1) s right join (select 1) one on true) sh
       where e.tenant_id = ${TU} and e.status = 'active' and e.joining_date <= wk.w + 6
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, P);

    // 8. Policy acknowledgements: one policy a month to every employee.
    await q("policy acknowledgements", `
      insert into lifecycle_events (id, tenant_id, employee_id, attributes, created_at, updated_at)
      select ${uid("pa", "e.id::text || m.m")}, ${TU}, e.id,
             jsonb_build_object('kind', 'policy_acknowledgement', 'code', 'PA-' || replace(m.m, '-', '') || '-' || e.employee_code,
               'policy', p.name || ' (' || p.code || ', ' || m.m || ')', 'audience', 'All employees', 'published_on', (w.ms + 1)::text,
               'acknowledgedOn', case when ack.ok then (w.ms + 2 + floor(${rnd("(e.id::text || m.m || 'pd')", 361)} * 10)::int)::text end,
               'comment', case when ack.ok then 'Read and understood' end,
               'status', case when ack.ok then 'Acknowledged' when m.m = to_char($3::date, 'YYYY-MM') then 'Pending acknowledgement' else 'Overdue' end, 'source', 'volume_seed'),
             (w.ms + 1)::timestamp, (w.ms + 1)::timestamp
        ${EMP_FROM}
        cross join lateral (select * from unnest($4::text[], $5::text[]) with ordinality x(code, name, o) where x.o = 1 + (substr(m.m, 6, 2)::int % ${POLICIES.length})) p
        cross join lateral (select ${rnd("(e.id::text || m.m || 'pk')", 362)} < case when m.m = to_char($3::date, 'YYYY-MM') then 0.6 else 0.95 end ok) ack
        ${EMP_WHERE}
      on conflict do nothing`, [...P, POLICIES.map((p) => p[0]), POLICIES.map((p) => p[1])]);

    // 9. Probation reviews: every employee whose six-month probation ends inside the window or the next month.
    await q("probation reviews", `
      insert into lifecycle_events (id, tenant_id, employee_id, attributes, created_at, updated_at)
      select ${uid("pr", "e.id::text")}, ${TU}, e.id,
             jsonb_build_object('kind', 'probation_review', 'code', 'PR-' || e.employee_code, 'personIdConfirmationDue', e.first_name || ' ' || e.last_name || ' (' || e.employee_code || ') / ' || pe.d::text,
               'recommendation', case when r.rating = 'needs_improvement' then 'extend_probation' else 'confirm' end, 'probationRating', r.rating,
               'assessment', case when r.rating = 'needs_improvement' then 'Needs support on delivery timelines; extension with a 90-day plan' else 'Met the role expectations and integrated well with the team' end,
               'extensionMonths', case when r.rating = 'needs_improvement' then 3 else 0 end,
               'confirmationEffectiveDate', case when r.rating <> 'needs_improvement' then (pe.d + 1)::text end,
               'approvalStatusApproverId', case when pe.d < $3::date then 'approved' else 'pending_approval' end,
               'status', case when pe.d < $3::date then 'Approved' else 'Pending' end, 'source', 'volume_seed'),
             (pe.d - 14)::timestamp, (pe.d - 14)::timestamp
        from employees e cross join lateral (select coalesce(e.probation_end_date, (e.joining_date + interval '6 months')::date) d) pe
        cross join lateral (select ($4::text[])[1 + floor(${rnd("(e.id::text || 'prr')", 371)} * ${PROBATION_RATINGS.length})::int] rating) r
       where e.tenant_id = ${TU} and e.status = 'active' and pe.d between to_date(($2::text[])[1] || '-01', 'YYYY-MM-DD') and ($3::date + interval '1 month')::date
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, [...P, [...PROBATION_RATINGS]]);

    // 10. Tax declarations: every employee's current-year declaration, replacing placeholder values.
    await q("tax declarations", `
      insert into tax_profiles (id, tenant_id, employee_id, jurisdiction_id, attributes, created_at, updated_at)
      select ${uid("tx", "e.id::text || fy.y")}, ${TU}, e.id, j.id,
             jsonb_build_object('code', 'TD-' || fy.y || '-' || e.employee_code, 'financialYear', fy.y, 'regime', r.reg, 'taxRegime', r.reg,
               'declarationType', case when r.reg = 'new' then 'Standard deduction only' else d.t end, 'amount', case when r.reg = 'new' then 75000 else d.a end,
               'projected_tds', round(greatest(0, e.basic_salary_minor / 100.0 * 2 * 12 - case when r.reg = 'new' then 1275000 else 500000 + d.a end) * 0.1 / 12),
               'status', case when ${rnd("(e.id::text || 'tv')", 381)} < 0.7 then 'Verified' else 'Submitted' end, 'source', 'volume_seed'),
             $3::date::timestamp - interval '60 days', $3::date::timestamp - interval '60 days'
        from employees e
        cross join lateral (select case when extract(month from $3::date) >= 4 then extract(year from $3::date)::int else extract(year from $3::date)::int - 1 end y0) y
        cross join lateral (select y.y0 || '-' || lpad(((y.y0 + 1) % 100)::text, 2, '0') y) fy
        cross join lateral (select jj.id from tax_profiles tp join jurisdictions jj on jj.id = tp.jurisdiction_id where tp.tenant_id = ${TU} limit 1) j
        cross join lateral (select case when ${rnd("(e.id::text || 'tr')", 382)} < 0.65 then 'new' else 'old' end reg) r
        cross join lateral (select * from unnest($4::text[], $5::int[]) with ordinality x(t, a, o) where x.o = 1 + floor(${rnd("(e.id::text || 'td')", 383)} * ${DECLARATIONS.length})::int) d
       where e.tenant_id = ${TU} and e.status = 'active'
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, [...P, DECLARATIONS.map((d) => d[0]), DECLARATIONS.map((d) => d[1])]);

    // 11. Salary simulations: each employee's current structure, from the real basic salary.
    await q("salary simulations", `
      insert into wage_base_simulations (id, tenant_id, requested_by_membership_id, rule_pack_version_id, salary_structure_id, attributes, created_at, updated_at)
      select ${uid("ws", "e.id::text")}, ${TU}, mb.id, rp.id, ss.id,
             jsonb_build_object('code', 'SIM-' || e.employee_code, 'employee_id', e.id, 'employee', e.first_name || ' ' || e.last_name || ' (' || e.employee_code || ')',
               'basic', round(e.basic_salary_minor / 100.0), 'hra', round(e.basic_salary_minor / 100.0 * 0.5), 'specialAllowance', round(e.basic_salary_minor / 100.0 * 0.5),
               'gross', round(e.basic_salary_minor / 100.0 * 2), 'take_home', round(e.basic_salary_minor / 100.0 * 2 - least(e.basic_salary_minor / 100.0, 15000) * 0.12 - 200),
               'effectiveFrom', to_date(($2::text[])[1] || '-01', 'YYYY-MM-DD')::text, 'status', 'Simulated', 'source', 'volume_seed'),
             $3::date::timestamp - interval '20 days', $3::date::timestamp - interval '20 days'
        from employees e
        cross join lateral (select id from memberships where tenant_id = ${TU} order by (role = 'hr-admin') desc, created_at limit 1) mb
        cross join lateral (select id from rule_pack_versions order by created_at desc limit 1) rp
        cross join lateral (select id from salary_structures where tenant_id = ${TU} order by created_at limit 1) ss
       where e.tenant_id = ${TU} and e.status = 'active' and e.basic_salary_minor > 0
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, P);

    // 12. Bank disbursement and reconciliation for every finalised run of the window.
    await q("bank disbursements", `
      insert into disbursement_batches (id, tenant_id, payroll_run_id, attributes, created_at, updated_at)
      select ${uid("db", "pr.id::text")}, ${TU}, pr.id,
             jsonb_build_object('code', 'DB-' || replace(pr.period, '-', ''), 'payrollRun', pr.period || ' · ' || pr.scope, 'bankGateway', ($4::text[])[1 + (abs(hashtext(pr.period)) % ${BANKS.length})],
               'checksum', md5(pr.id::text || pr.net_minor::text), 'makerReference', 'MKR-' || replace(pr.period, '-', ''), 'checkerReference', 'CHK-' || replace(pr.period, '-', ''),
               'bank_file', 'SAL_' || replace(pr.period, '-', '') || '.txt', 'total', round(pr.net_minor / 100.0, 2), 'employees', pr.employee_count, 'status', 'Released', 'source', 'volume_seed'),
             coalesce(pr.finalized_at, now()), coalesce(pr.finalized_at, now())
        from payroll_runs pr where pr.tenant_id = ${TU} and pr.status in ('finalized', 'posted', 'paid') and pr.period = any($2::text[])
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, [...P, [...BANKS]]);
    await q("payroll reconciliation", `
      insert into reconciliation_items (id, tenant_id, attributes, created_at, updated_at)
      select ${uid("ri", "pr.id::text || c.k")}, ${TU},
             jsonb_build_object('code', 'RI-' || replace(pr.period, '-', '') || '-' || c.k, 'payrollRun', pr.period || ' · ' || pr.scope, 'payroll_run_id', pr.id, 'reconciliationType', c.l,
               'control', c.l, 'expected', round(pr.net_minor / 100.0, 2), 'actual', round(pr.net_minor / 100.0, 2), 'variance', 0, 'resolution', 'Bank file total matches the approved run', 'status', 'Reconciled', 'source', 'volume_seed'),
             coalesce(pr.finalized_at, now()) + interval '1 day', coalesce(pr.finalized_at, now()) + interval '1 day'
        from payroll_runs pr cross join (values ('BANK', 'Net pay vs bank file'), ('GL', 'Net pay vs GL journal')) c(k, l)
       where pr.tenant_id = ${TU} and pr.status in ('finalized', 'posted', 'paid') and pr.period = any($2::text[])
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, P);

    // 13. Statutory register: each monthly form for each month of the window (quarterly TDS in the quarter's last month).
    await q("statutory register", `
      insert into statutory_register (id, tenant_id, status, attributes, created_at, updated_at)
      select ${uid("sr", "m.m || f.code")}, ${TU}, st.s,
             jsonb_build_object('code', 'SR-' || replace(m.m, '-', '') || '-' || f.code, 'formCode', f.code, 'name', f.name, 'jurisdiction', f.j, 'period', m.m,
               'acknowledgement', case when st.s in ('Filed', 'Accepted') then 'ACK-' || replace(m.m, '-', '') || '-' || f.code end, 'status', st.s, 'source', 'volume_seed'),
             (to_date(m.m || '-01', 'YYYY-MM-DD') + interval '1 month 10 days'), (to_date(m.m || '-01', 'YYYY-MM-DD') + interval '1 month 10 days')
        from unnest($2::text[]) m(m) cross join unnest($4::text[], $5::text[], $6::text[]) f(code, j, name)
        cross join lateral (select case when m.m = to_char($3::date, 'YYYY-MM') then 'Prepared' else 'Accepted' end s) st
       where f.code <> 'TDS-24Q' or substr(m.m, 6, 2) in ('03', '06', '09', '12')
      and $2::text[] is not null and $3::date is not null
      on conflict do nothing`, [...P, STATUTORY_FORMS.map((f) => f[0]), STATUTORY_FORMS.map((f) => f[1]), STATUTORY_FORMS.map((f) => f[2])]);
    // 14. Internal job postings and applicants; 15. statutory obligation calendar and deposited challans (see ijp-dues.ts).
    await seedInternalMobility(q, ctx.today);
    await seedStatutoryDues(q, ctx.today, months);
    if (dryRun) throw new DryRun();
  }); } catch (error) { if (!(error instanceof DryRun)) throw error; out.push("DRY RUN: rolled back"); }
  return `months ${months.join(", ")}: ${out.join(", ")}`;
}
