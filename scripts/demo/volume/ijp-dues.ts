/**
 * Volume phase, registers (continued): internal job postings with internal applicants, and the statutory obligation calendar
 * with deposited challans for the payroll periods of the window.
 *
 *  - Internal postings: a deterministic handful of the approved requisitions the hiring section raised are opened to internal
 *    applicants (`requisitions.attributes.internal_posting`, the shape POST /api/v1/internal-jobs writes), one more is closed.
 *  - Internal applications: active employees from other departments who meet the posting's rules (service, last final rating,
 *    a current manager on record, not the hiring manager) apply; they sit at every pipeline stage, with the current manager's
 *    acknowledgement recorded once past `applied` (`vp_feature_records`, kind `internal_job_application`).
 *  - Obligation calendar: one entry per statutory head, legal entity and state (state heads only) that the payroll lines of a
 *    counted run actually carry, tagged with head, period and state so the statutory dues screen matches it exactly.
 *  - Challans: the dues of finalised runs whose due date has passed are recorded as deposited for the summed liability; a few
 *    are deposited after the due date with a reason, so the late status is represented.
 *
 * Amounts are never computed here: liabilities are the sums of the engine's own payroll lines. Idempotent: ids derive from
 * natural keys (`uid`), inserts are `on conflict do nothing`, the posting update only touches requisitions without a posting.
 */
import { rnd, TU, uid } from "./core";

/** Runs one savepointed step; `$1` is the tenant. */
export type Step = (label: string, sql: string, params?: unknown[]) => Promise<void>;

const OPEN_POSTINGS = 4;
const CLOSED_POSTINGS = 1;
const POSTING_OPENED_DAYS_AGO = 10;
const POSTING_WINDOW_DAYS = 30;
const MIN_TENURE_MONTHS = 12;
const MIN_LAST_RATING = 3;
const MANAGER_NOTICE_DAYS = 7;
const APPLICANTS_PER_POSTING = 4;
const STAGES = ["applied", "screening", "interview", "selected"] as const;
const STATEMENTS = [
  "I have worked closely with this team on shared deliverables and want to grow into the role full time.",
  "The role builds directly on the systems I support today, and my manager and I have discussed this move.",
  "I am looking for broader exposure in this function and can bring the process knowledge from my current team.",
  "My last two review cycles focused on skills this role needs, and I would like to apply them in a new team.",
] as const;

/** Statutory heads as the payroll lines carry them; the employer line codes fold into their head. */
const LINE_CODES = ["tds", "pf", "pf_employer", "esi", "esi_employer", "pt", "lwf", "lwf_employer"] as const;
const COUNTED_RUN_STATUSES = ["calculated", "approved", "finalized", "posted", "paid"] as const;
const FINAL_RUN_STATUSES = ["finalized", "posted", "paid"] as const;
/** Demo schedule: day of the following month each head falls due (state heads use the month end). */
const CALENDAR: ReadonlyArray<readonly [head: string, formCode: string, title: string, authority: string, dueDay: number | null]> = [
  ["tds", "TDS-281", "TDS deposit on salaries (Challan 281)", "Income Tax Department", 7],
  ["pf", "PF-ECR", "Provident fund ECR and remittance", "EPFO", 15],
  ["esi", "ESI-MC", "ESI monthly contribution", "ESIC", 15],
  ["pt", "PT", "Professional tax remittance", "State commercial tax department", null],
  ["lwf", "LWF", "Labour welfare fund contribution", "State labour welfare board", null],
];
const LATE_SHARE = 0.12;
const LATE_DAYS = 3;
const LATE_REASONS = ["Bank portal outage on the due date; deposited on the next working day.", "Challan generated after the payroll correction run was approved."] as const;
const BANKS = ["HDFC Bank", "ICICI Bank", "State Bank of India"] as const;

/** The dues of one period window: head, legal entity, state (state heads only), currency and summed liability. */
const DUES = `
  with lines as (
    select r.period, r.status run_status,
           case l.attributes->>'code' when 'pf_employer' then 'pf' when 'esi_employer' then 'esi' when 'lwf_employer' then 'lwf' else l.attributes->>'code' end head,
           coalesce(e.legal_entity_id, pg.legal_entity_id) le, nullif(upper(trim(loc.attributes->>'state')), '') st, coalesce(r.currency, 'INR') cur,
           (l.attributes->>'amount_minor')::bigint amt
      from payroll_lines l
      join payroll_run_employees pre on pre.tenant_id = l.tenant_id and pre.id = l.payroll_run_employee_id
      join payroll_runs r on r.tenant_id = pre.tenant_id and r.id = pre.payroll_run_id
      left join pay_groups pg on pg.tenant_id = r.tenant_id and pg.id = r.pay_group_id
      left join employees e on e.tenant_id = pre.tenant_id and e.id = pre.employee_id
      left join lateral (select m.attributes from locations m where m.tenant_id = e.tenant_id and m.attributes->>'code' = e.location order by m.created_at limit 1) loc on true
     where l.tenant_id = ${TU} and r.period = any($2::text[]) and r.status = any($4::text[])
       and l.attributes->>'code' = any($5::text[]) and l.attributes->>'amount_minor' ~ '^-?[0-9]+$'
  )
  select period, head, le, case when head in ('pt', 'lwf') then st end st, cur, sum(amt) amt,
         bool_and(run_status = any($6::text[])) final
    from lines where le is not null
   group by period, head, le, case when head in ('pt', 'lwf') then st end, cur
  having sum(amt) > 0`;

export async function seedInternalMobility(q: Step, today: string): Promise<void> {
  // Postings: rank the approved requisitions deterministically; the first OPEN_POSTINGS open, the next CLOSED_POSTINGS closed.
  await q("internal job postings", `
    update requisitions r set version = r.version + 1, updated_at = now(),
           attributes = jsonb_set(r.attributes, '{internal_posting}', jsonb_build_object(
             'status', case when p.rank <= ${OPEN_POSTINGS} then 'open' else 'closed' end,
             'opensOn', ($2::date - ${POSTING_OPENED_DAYS_AGO})::text,
             'closesOn', case when p.rank <= ${OPEN_POSTINGS} then ($2::date - ${POSTING_OPENED_DAYS_AGO} + ${POSTING_WINDOW_DAYS})::text else ($2::date - 1)::text end,
             'targetLocation', coalesce(p.location, ''), 'summary', 'Open to internal applicants first: ' || coalesce(r.attributes->>'designation', r.attributes->>'title') || '.',
             'eligibility', jsonb_build_object('minTenureMonths', ${MIN_TENURE_MONTHS}, 'minLastRating', ${MIN_LAST_RATING}, 'managerNoticeDays', ${MANAGER_NOTICE_DAYS}),
             'postedAt', (($2::date - ${POSTING_OPENED_DAYS_AGO})::timestamp + interval '10 hours')::text, 'postedByMembershipId', null, 'source', 'volume_seed')
             || case when p.rank > ${OPEN_POSTINGS} then jsonb_build_object('closedAt', (($2::date - 1)::timestamp + interval '18 hours')::text, 'closedReason', 'Filled from the internal shortlist') else '{}'::jsonb end, true)
      from (select r2.id, row_number() over (order by md5(r2.id::text)) rank,
                   (select coalesce(lc.attributes->>'name', hm.location) from employees hm
                      left join lateral (select l.attributes from locations l where l.tenant_id = hm.tenant_id and l.attributes->>'code' = hm.location order by l.created_at limit 1) lc on true
                     where hm.tenant_id = r2.tenant_id and hm.id = r2.hiring_manager_employee_id) location
              from requisitions r2 where r2.tenant_id = ${TU} and r2.attributes->>'status' = 'approved' and r2.attributes->>'source' = 'volume_seed') p
     where r.tenant_id = ${TU} and r.id = p.id and p.rank <= ${OPEN_POSTINGS + CLOSED_POSTINGS} and not (r.attributes ? 'internal_posting')
       and $2::date is not null`, [today]);

  // Applications: eligible employees of other departments, one stage each, acknowledged by the current manager past `applied`.
  await q("internal job applications", `
    insert into vp_feature_records (id, tenant_id, kind, employee_id, reference_id, external_key, status, effective_on, data, created_at, updated_at)
    select ${uid("ijp", "r.id::text || c.id::text")}, ${TU}, 'internal_job_application', c.id, r.id, 'IJP:' || r.id::text || ':' || c.id::text, s.stage, s.applied_on,
           jsonb_build_object('version', 1, 'appliedOn', s.applied_on::text, 'statement', ($3::text[])[1 + (c.n - 1) % ${STATEMENTS.length}],
             'managerEmployeeId', c.manager_employee_id, 'managerNoticeDays', ${MANAGER_NOTICE_DAYS}, 'targetLocation', r.attributes->'internal_posting'->>'targetLocation',
             'eligibility', jsonb_build_array(
               jsonb_build_object('rule', 'active', 'passed', true, 'required', null, 'actual', null),
               jsonb_build_object('rule', 'window', 'passed', true, 'required', null, 'actual', null),
               jsonb_build_object('rule', 'not_hiring_manager', 'passed', true, 'required', null, 'actual', null),
               jsonb_build_object('rule', 'tenure', 'passed', true, 'required', ${MIN_TENURE_MONTHS}, 'actual', c.months),
               jsonb_build_object('rule', 'rating', 'passed', true, 'required', ${MIN_LAST_RATING}, 'actual', c.rating)),
             'acknowledgement', case when s.stage = 'applied' then null else jsonb_build_object('at', (s.applied_on::timestamp + interval '1 day 11 hours')::text, 'comment', null,
               'byMembershipId', null, 'byEmployeeId', c.manager_employee_id) end,
             'history', (select jsonb_agg(jsonb_build_object('stage', ($4::text[])[h], 'at', (s.applied_on::timestamp + (h - 1) * interval '2 days' + interval '10 hours')::text, 'note', null, 'byMembershipId', null) order by h)
                           from generate_series(1, c.n) h),
             'source', 'volume_seed'),
           s.applied_on::timestamp + interval '10 hours', s.applied_on::timestamp + interval '10 hours'
      from requisitions r
      cross join lateral (
        select e.id, e.manager_employee_id, row_number() over (order by md5(e.id::text || r.id::text))::int n,
               (extract(year from age($2::date, e.joining_date)) * 12 + extract(month from age($2::date, e.joining_date)))::int months, rt.rating
          from employees e
          cross join lateral (select (rp.attributes->>'final_rating')::numeric rating from review_participants rp
                               where rp.tenant_id = e.tenant_id and rp.employee_id = e.id and rp.attributes->>'final_rating' ~ '^[0-9]+(\\.[0-9]+)?$'
                               order by rp.created_at desc limit 1) rt
         where e.tenant_id = ${TU} and e.status = 'active' and e.manager_employee_id is not null
           and e.id is distinct from r.hiring_manager_employee_id and e.department is distinct from r.attributes->>'department'
           and e.joining_date <= ($2::date - interval '${MIN_TENURE_MONTHS} months')::date and rt.rating >= ${MIN_LAST_RATING}
         order by md5(e.id::text || r.id::text) limit ${APPLICANTS_PER_POSTING}) c
      cross join lateral (select ($4::text[])[c.n] stage, ((r.attributes->'internal_posting'->>'opensOn')::date + c.n - 1) applied_on) s
     where r.tenant_id = ${TU} and r.attributes->'internal_posting'->>'source' = 'volume_seed' and r.attributes->'internal_posting'->>'status' = 'open'
    on conflict do nothing`, [today, [...STATEMENTS], [...STAGES]]);
}

export async function seedStatutoryDues(q: Step, today: string, months: readonly string[]): Promise<void> {
  const base = [[...months], today, [...COUNTED_RUN_STATUSES], [...LINE_CODES], [...FINAL_RUN_STATUSES]];
  // Obligation calendar: an entry for every due the payroll lines carry, due in the month after the period.
  await q("statutory obligation calendar", `
    insert into compliance_calendar_items (id, tenant_id, legal_entity_id, attributes, created_at, updated_at)
    select ${uid("cal", "d.period || d.head || d.le::text || coalesce(d.st, '-')")}, ${TU}, d.le,
           jsonb_build_object('code', 'OBL-' || replace(d.period, '-', '') || '-' || upper(d.head) || coalesce('-' || d.st, ''),
             'title', c.title || ' · ' || to_char(to_date(d.period || '-01', 'YYYY-MM-DD'), 'Mon YYYY') || coalesce(' · ' || d.st, ''),
             'form_code', c.form_code || coalesce('-' || d.st, ''), 'head', d.head, 'period', d.period, 'state_code', d.st, 'state', d.st, 'authority', c.authority,
             'due_date', dd.due::text, 'status', case when d.final and dd.due < $3::date then 'filed' else 'scheduled' end, 'source', 'volume_seed'),
           to_date(d.period || '-01', 'YYYY-MM-DD')::timestamp, to_date(d.period || '-01', 'YYYY-MM-DD')::timestamp
      from (${DUES}) d
      join unnest($7::text[], $8::text[], $9::text[], $10::text[], $11::int[]) c(head, form_code, title, authority, due_day) on c.head = d.head
      cross join lateral (select case when c.due_day is null then (to_date(d.period || '-01', 'YYYY-MM-DD') + interval '2 months - 1 day')::date
                                      else (to_date(d.period || '-01', 'YYYY-MM-DD') + interval '1 month' + (c.due_day - 1) * interval '1 day')::date end due) dd
    on conflict do nothing`, [...base, CALENDAR.map((c) => c[0]), CALENDAR.map((c) => c[1]), CALENDAR.map((c) => c[2]), CALENDAR.map((c) => c[3]), CALENDAR.map((c) => c[4])]);

  // Challans: every final due whose due date has passed, for the liability summed from the lines; a seeded share is late.
  await q("statutory challans", `
    insert into vp_feature_records (id, tenant_id, kind, external_key, status, effective_on, data, created_at, updated_at)
    select ${uid("chl", "d.period || d.head || d.le::text || coalesce(d.st, '-')")}, ${TU}, 'statutory_challan',
           'CHALLAN:' || d.period || ':' || d.head || ':' || d.le::text || ':' || coalesce(d.st, '-'), 'paid', p.paid_on,
           jsonb_build_object('period', d.period, 'head', d.head, 'legalEntityId', d.le, 'stateCode', d.st,
             'challanReference', upper(d.head) || '-' || replace(d.period, '-', '') || '-' || upper(left(md5(d.le::text || coalesce(d.st, '')), 6)),
             'paidOn', p.paid_on::text, 'amountPaidMinor', d.amt::text, 'currency', d.cur,
             'bankReference', ($8::text[])[1 + (abs(hashtext(d.le::text || d.head)) % ${BANKS.length})] || ' / ' || upper(left(md5(d.period || d.head || d.le::text), 10)),
             'lateReason', case when p.late then ($7::text[])[1 + (abs(hashtext(d.period || d.head)) % ${LATE_REASONS.length})] end, 'note', null,
             'dueDate', cal.due::text, 'calendarItemId', cal.id, 'liabilityMinorAtCapture', d.amt::text, 'provisionalAtCapture', false, 'source', 'volume_seed'),
           p.paid_on::timestamp + interval '15 hours', p.paid_on::timestamp + interval '15 hours'
      from (${DUES}) d
      join lateral (select ci.id, (ci.attributes->>'due_date')::date due from compliance_calendar_items ci
                     where ci.tenant_id = ${TU} and ci.legal_entity_id = d.le and ci.attributes->>'head' = d.head and ci.attributes->>'period' = d.period
                       and ci.attributes->>'state_code' is not distinct from d.st and ci.record_status = 'active' limit 1) cal on true
      cross join lateral (select ${rnd("(d.period || d.head || d.le::text || coalesce(d.st, ''))", 401)} < ${LATE_SHARE} late) lt
      cross join lateral (select lt.late, case when lt.late then cal.due + ${LATE_DAYS} else cal.due - 1 - floor(${rnd("(d.period || d.head || d.le::text)", 402)} * 4)::int end paid_on) p
     where d.final and cal.due < $3::date and p.paid_on <= $3::date
    on conflict do nothing`, [...base, [...LATE_REASONS], [...BANKS]]);
}
