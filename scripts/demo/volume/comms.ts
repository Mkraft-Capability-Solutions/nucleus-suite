/** Volume phase, communication: notifications per member, monthly announcements, and the engagement feed (anniversaries, recognition, news). */
import { inTenantTx, rnd, TU, uid, type Ctx } from "./core";

const NOTIFICATIONS_PER_MEMBER = 60;
const READ_AFTER_DAYS = 14;
const READ_SHARE = 0.95;
const ANNOUNCEMENT_TEMPLATES: ReadonlyArray<{ type: string; title: string; body: string }> = [
  { type: "general", title: "Payroll calendar and cut-off dates for {m}", body: "Attendance and leave inputs must be final by the cut-off shown in the payroll calendar. Payslips are published after approval." },
  { type: "event", title: "Town hall and Q&A session - {m}", body: "Leadership shares progress and answers questions from teams. Questions can be submitted in advance through the engagement feed." },
  { type: "policy", title: "Policy reminder for {m}: attendance regularization", body: "Missing punches should be regularized within three working days with a reason; approvals follow the standard chain." },
];
const FEED_NEWS = ["Quarterly business update shared with all teams", "New learning paths published in the learning hub", "Wellness week: health check-up slots are open", "Office safety drill completed across all locations", "Referral programme reminder: refer a colleague and earn a reward", "Open house with the leadership team this month"] as const;
const RECOGNITION = ["for outstanding ownership during a critical release", "for going the extra mile supporting a new joiner", "for improving a recurring process and saving team time", "for excellent customer feedback this month", "for mentoring peers through a difficult project"] as const;
const NOTIFICATION_KINDS: ReadonlyArray<{ event: string; title: string; body: string }> = [
  { event: "payslip.published", title: "Payslip available", body: "Your payslip for {m} is available in the payslip section." },
  { event: "leave.decision", title: "Leave request update", body: "A leave request awaiting your attention has been updated." },
  { event: "approval.pending", title: "Approval pending", body: "There are requests waiting for your approval." },
  { event: "attendance.regularization", title: "Regularization request", body: "An attendance regularization needs review." },
  { event: "announcement.published", title: "New announcement", body: "A new announcement has been published for the company." },
  { event: "document.expiring", title: "Document expiring", body: "A document on file is due to expire soon. Please upload a renewal." },
];
const ANNIVERSARIES_PER_MONTH = 4;
const RECOGNITIONS_PER_MONTH = 3;
const NEWS_PER_MONTH = 2;
const RECOGNITION_AUDIENCE_SHARE = 0.5;

export async function comms(ctx: Ctx): Promise<string> {
  const out: string[] = [];
  await inTenantTx(ctx, async (db) => {
    const q = async (label: string, sql: string, params: unknown[] = []) => { try { out.push(`${label} ${(await db.query(sql, [ctx.tenantId, ...params])).rowCount}`); } catch (error) { throw new Error(`${label}: ${error instanceof Error ? error.message : String(error)}`); } };
    await q("notifications", `
      insert into notifications (id, tenant_id, membership_id, attributes, created_at, updated_at)
      select ${uid("nt", "m.id::text || g.n")}, ${TU}, m.id,
             jsonb_build_object('title', k.title, 'body', replace(k.body, '{m}', to_char(d.ts, 'Mon YYYY')), 'event_type', k.event, 'dedupe_key', 'vol:' || m.id::text || ':' || g.n,
               'read', (${rnd("(m.id::text || g.n)", 82)} < ${READ_SHARE} and ($2::date - d.ts::date) > ${READ_AFTER_DAYS}), 'source', 'volume_seed'), d.ts, d.ts
        from memberships m cross join generate_series(1, ${NOTIFICATIONS_PER_MEMBER}) g(n)
        cross join lateral (select ($3::date + floor(${rnd("(m.id::text || g.n)", 81)} * ($2::date - $3::date))::int)::timestamp + interval '9 hours' + ${rnd("(m.id::text || g.n)", 83)} * interval '8 hours' ts) d
        cross join lateral (select * from unnest($4::text[], $5::text[], $6::text[]) with ordinality t(event, title, body, ord) where t.ord = 1 + floor(${rnd("(m.id::text || g.n)", 84)} * ${NOTIFICATION_KINDS.length})::int) k
       where m.tenant_id = ${TU} and m.status = 'active'
      on conflict do nothing`, [ctx.today, ctx.windowStart, NOTIFICATION_KINDS.map((k) => k.event), NOTIFICATION_KINDS.map((k) => k.title), NOTIFICATION_KINDS.map((k) => k.body)]);

    await q("announcements", `
      insert into announcements (id, tenant_id, title, body, type, pinned, author_name, created_by_membership_id, expires_at, created_at, updated_at)
      select ${uid("an", "m.m || t.ord")}, ${TU}, replace(t.title, '{m}', to_char(to_date(m.m || '-01', 'YYYY-MM-DD'), 'FMMonth YYYY')), t.body, t.type, (m.m = $3::text and t.ord = 1),
             (select u.name from memberships mb join "user" u on u.id = mb.user_id where mb.tenant_id = ${TU} order by (mb.role = 'hr-admin') desc, mb.created_at limit 1),
             (select mb.id from memberships mb where mb.tenant_id = ${TU} order by (mb.role = 'hr-admin') desc, mb.created_at limit 1),
             (to_date(m.m || '-01', 'YYYY-MM-DD') + (2 + t.ord::int * 8) + 30)::timestamp,
             (to_date(m.m || '-01', 'YYYY-MM-DD') + (2 + t.ord::int * 8))::timestamp + interval '10 hours', (to_date(m.m || '-01', 'YYYY-MM-DD') + (2 + t.ord::int * 8))::timestamp + interval '10 hours'
        from unnest($2::text[]) m(m) cross join unnest($4::text[], $5::text[], $6::text[]) with ordinality t(type, title, body, ord)
       where to_date(m.m || '-01', 'YYYY-MM-DD') + (2 + t.ord::int * 8) <= $7::date
         and not exists (select 1 from announcements a where a.tenant_id = ${TU} and a.title = replace(t.title, '{m}', to_char(to_date(m.m || '-01', 'YYYY-MM-DD'), 'FMMonth YYYY')))
      on conflict do nothing`, [ctx.months, ctx.months[ctx.months.length - 1], ANNOUNCEMENT_TEMPLATES.map((a) => a.type), ANNOUNCEMENT_TEMPLATES.map((a) => a.title), ANNOUNCEMENT_TEMPLATES.map((a) => a.body), ctx.today]);

    const feedBase = `from unnest($2::text[]) m(m)`;
    await q("feed anniversaries", `
      insert into feed_posts (id, tenant_id, author_employee_id, attributes, created_at, updated_at)
      select ${uid("fa", "e.id::text || m.m")}, ${TU}, (select a.id from employees a where a.tenant_id = ${TU} and a.status = 'active' order by a.employee_code limit 1),
             jsonb_build_object('title', 'Work anniversary: ' || e.first_name || ' ' || e.last_name, 'body', e.first_name || ' completes ' || (substr(m.m, 1, 4)::int - extract(year from e.joining_date)::int) || ' year(s) with us. Thank you for your contribution.',
               'audience', 'all', 'kind', 'milestone', 'published_by', 'system', 'source', 'volume_seed'),
             (to_date(m.m || '-01', 'YYYY-MM-DD') + (extract(day from e.joining_date)::int - 1) % 27)::timestamp + interval '8 hours', (to_date(m.m || '-01', 'YYYY-MM-DD') + (extract(day from e.joining_date)::int - 1) % 27)::timestamp + interval '8 hours'
        ${feedBase}
        cross join lateral (select e.* from employees e where e.tenant_id = ${TU} and extract(month from e.joining_date)::int = substr(m.m, 6, 2)::int and extract(year from e.joining_date)::int < substr(m.m, 1, 4)::int
                               and e.joining_date <= $3::date order by ${rnd("(e.id::text || m.m)", 85)} limit ${ANNIVERSARIES_PER_MONTH}) e
      on conflict do nothing`, [ctx.months, ctx.today]);
    await q("feed recognition", `
      insert into feed_posts (id, tenant_id, author_employee_id, attributes, created_at, updated_at)
      select ${uid("fr", "m.m || g.i")}, ${TU}, a.id,
             jsonb_build_object('title', 'Spot award: ' || e.first_name || ' ' || e.last_name, 'body', 'Recognised ' || ($4::text[])[1 + floor(${rnd("(m.m || g.i)", 86)} * ${RECOGNITION.length})::int % ${RECOGNITION.length}] || '.',
               'audience', case when ${rnd("(m.m || g.i)", 87)} < ${RECOGNITION_AUDIENCE_SHARE} then e.department else 'all' end, 'kind', 'recognition', 'published_by', a.employee_code, 'source', 'volume_seed', 'recipient_code', e.employee_code),
             (to_date(m.m || '-01', 'YYYY-MM-DD') + 3 + g.i * 7)::timestamp + interval '15 hours', (to_date(m.m || '-01', 'YYYY-MM-DD') + 3 + g.i * 7)::timestamp + interval '15 hours'
        ${feedBase} cross join generate_series(1, ${RECOGNITIONS_PER_MONTH}) g(i)
        cross join lateral (select e.* from employees e where e.tenant_id = ${TU} and e.joining_date < to_date(m.m || '-01', 'YYYY-MM-DD') and e.status in ('active', 'separated') order by ${rnd("(e.id::text || m.m || g.i)", 88)} limit 1) e
        cross join lateral (select a.* from employees a where a.tenant_id = ${TU} and a.id <> e.id and a.joining_date < to_date(m.m || '-01', 'YYYY-MM-DD') order by ${rnd("(a.id::text || m.m || g.i)", 89)} limit 1) a
       where to_date(m.m || '-01', 'YYYY-MM-DD') + 3 + g.i * 7 <= $3::date
      on conflict do nothing`, [ctx.months, ctx.today, [...RECOGNITION]]);
    await q("feed news", `
      insert into feed_posts (id, tenant_id, author_employee_id, attributes, created_at, updated_at)
      select ${uid("fn", "m.m || g.i")}, ${TU}, (select a.id from employees a where a.tenant_id = ${TU} and a.status = 'active' order by a.employee_code limit 1),
             jsonb_build_object('title', ($4::text[])[1 + floor(${rnd("(m.m || g.i)", 90)} * ${FEED_NEWS.length})::int % ${FEED_NEWS.length}], 'body', 'Shared with all employees in ' || to_char(to_date(m.m || '-01', 'YYYY-MM-DD'), 'FMMonth YYYY') || '.',
               'audience', 'all', 'kind', 'news', 'published_by', 'system', 'source', 'volume_seed'),
             (to_date(m.m || '-01', 'YYYY-MM-DD') + 5 + g.i * 11)::timestamp + interval '11 hours', (to_date(m.m || '-01', 'YYYY-MM-DD') + 5 + g.i * 11)::timestamp + interval '11 hours'
        ${feedBase} cross join generate_series(1, ${NEWS_PER_MONTH}) g(i) where to_date(m.m || '-01', 'YYYY-MM-DD') + 5 + g.i * 11 <= $3::date
      on conflict do nothing`, [ctx.months, ctx.today, [...FEED_NEWS]]);
    await q("feed audiences", `
      insert into feed_audiences (id, tenant_id, feed_post_id, department_id, attributes, created_at, updated_at)
      select ${uid("fau", "p.id::text")}, ${TU}, p.id, d.id, jsonb_build_object('audience', p.attributes->>'audience', 'source', 'volume_seed'), p.created_at, p.created_at
        from feed_posts p join departments d on d.tenant_id = p.tenant_id and d.attributes->>'code' = p.attributes->>'audience'
       where p.tenant_id = ${TU} and p.attributes->>'source' = 'volume_seed' on conflict do nothing`);
  });
  return out.join(", ");
}
