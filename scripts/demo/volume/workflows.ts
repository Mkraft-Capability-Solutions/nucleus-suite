/**
 * Volume phase, workflows: every table whose rows go through an approval (it has a `workflow_instance_id` column) gets
 * a published three-step definition (submit → manager review → HR review) and one engine instance per record, with the
 * instance state and task decisions derived from the record's own status. The record is then linked to its instance.
 * Deterministic ids (`uid`) and `where not exists` make it idempotent.
 */
import { T, TU, uid, rnd, type Ctx } from "./core";

const STEPS = [
  { key: "submit", kind: "task", sla: null, position: 1 },
  { key: "manager_review", kind: "approval", sla: 1440, position: 2 },
  { key: "hr_review", kind: "approval", sla: 2880, position: 3 },
] as const;

/** Record status → instance state (instance check constraint values). */
const STATE_SQL = (status: string): string => `case
  when ${status} ~* 'reject|declin|denied' then 'rejected'
  when ${status} ~* 'cancel|withdr|revok|void' then 'cancelled'
  when ${status} ~* 'pend|submit|review|draft|open|request|progress|await|new' then 'in_progress'
  when ${status} ~* 'approv|accept|sanction' then 'approved'
  else 'completed' end`;

type Shape = { table_name: string; cols: string[] };

export async function workflows(ctx: Ctx): Promise<string> {
  const tables = (await ctx.pool.query<Shape>(`select c.table_name, array_agg(c.column_name::text) cols
      from information_schema.columns c join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
     where c.table_schema = 'public' and c.table_name not like 'workflow\\_%' group by c.table_name
    having bool_or(c.column_name = 'workflow_instance_id') and bool_or(c.column_name = 'tenant_id') and bool_or(c.column_name = 'id') order by 1`)).rows;
  let instances = 0;
  for (const { table_name: table, cols } of tables) {
    const code = `seed.${table}`;
    const has = (c: string) => cols.includes(c);
    const client = await ctx.pool.connect();
    try {
      await client.query("begin");
      await client.query(`select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)`, [ctx.tenantId]);
      const def = uid("wfd", `'${code}'`);
      const ver = uid("wfv", `'${code}'`);
      await client.query(`insert into workflow_definitions (id, tenant_id, code, name, subject_type, status)
          select ${def}, ${TU}, '${code}', initcap(replace('${table}', '_', ' ')) || ' approval', '${table}', 'active'
           where not exists (select 1 from workflow_definitions where tenant_id = ${TU} and code = '${code}')`, [ctx.tenantId]);
      await client.query(`insert into workflow_versions (id, tenant_id, workflow_definition_id, version, definition, published_at)
          select ${ver}, ${TU}, d.id, 1, jsonb_build_object('steps', '${STEPS.map((s) => s.key).join(",")}'), now()
            from workflow_definitions d where d.tenant_id = ${TU} and d.code = '${code}'
             and not exists (select 1 from workflow_versions v where v.tenant_id = ${TU} and v.workflow_definition_id = d.id and v.version = 1)`, [ctx.tenantId]);
      const verId = `(select v.id from workflow_versions v join workflow_definitions d on d.id = v.workflow_definition_id where d.tenant_id = ${TU} and d.code = '${code}' and v.version = 1)`;
      for (const s of STEPS) {
        await client.query(`insert into workflow_steps (id, tenant_id, workflow_version_id, step_key, name, kind, sla_minutes, position, assignee_rule)
            select ${uid("wfs", `'${code}:${s.key}'`)}, ${TU}, ${verId}, '${s.key}', initcap(replace('${s.key}', '_', ' ')), '${s.kind}', ${s.sla ?? "null"}, ${s.position},
                   jsonb_build_object('rule', '${s.key === "submit" ? "requester" : s.key === "manager_review" ? "reporting_manager" : "hr_partner"}')
             where not exists (select 1 from workflow_steps where tenant_id = ${TU} and workflow_version_id = ${verId} and step_key = '${s.key}')`, [ctx.tenantId]);
      }
      const step = (k: string) => `(select id from workflow_steps where tenant_id = ${TU} and workflow_version_id = ${verId} and step_key = '${k}')`;
      for (const [from, to, event] of [["submit", "manager_review", "submitted"], ["manager_review", "hr_review", "approved"], ["hr_review", null, "approved"], ["manager_review", null, "rejected"]] as const) {
        await client.query(`insert into workflow_transitions (id, tenant_id, workflow_version_id, from_step_id, to_step_id, event, priority)
            select ${uid("wft", `'${code}:${from}:${event}'`)}, ${TU}, ${verId}, ${step(from)}, ${to ? step(to) : "null"}, '${event}', ${event === "rejected" ? 50 : 100}
             where not exists (select 1 from workflow_transitions where id = ${uid("wft", `'${code}:${from}:${event}'`)})`, [ctx.tenantId]);
      }
      const status = has("status") ? "coalesce(r.status::text, '')" : has("record_status") ? "coalesce(r.record_status::text, '')" : "''";
      const employee = has("employee_id") ? "r.employee_id" : "null::uuid";
      const created = has("created_at") ? "r.created_at" : "now()";
      // Members with a user: requester and the two approvers are picked deterministically from the record id.
      await client.query(`with m as (select id, user_id, employee_id, row_number() over (order by id) - 1 n, count(*) over () c from memberships where tenant_id = ${TU}),
        src as (select r.id::text rid, ${employee} emp, ${created} at, ${STATE_SQL(status)} st from "${table}" r where r.tenant_id::text = ${T} and r.workflow_instance_id is null)
        insert into workflow_instances (id, tenant_id, workflow_version_id, definition_code, subject_type, subject_id, state, current_step_key,
                                        requester_membership_id, requester_employee_id, started_by_user_id, context, mode, legacy_ref, completed_at, created_at, updated_at)
        select ${uid("wfi", `'${table}:' || src.rid`)}, ${TU}, ${verId}, '${code}', '${table}', src.rid, src.st,
               case src.st when 'in_progress' then case when ${rnd("src.rid", 71)} < 0.5 then 'manager_review' else 'hr_review' end else 'hr_review' end,
               rq.id, coalesce(src.emp, rq.employee_id), rq.user_id, jsonb_build_object('source', 'seed', 'table', '${table}'), 'engine', '${table}:' || src.rid,
               case when src.st = 'in_progress' then null else src.at + interval '2 days' end, src.at, src.at
          from src join m rq on rq.n = abs(hashtext(src.rid)) % rq.c
         where not exists (select 1 from workflow_instances w where w.tenant_id = ${TU} and w.definition_code = '${code}' and w.subject_type = '${table}' and w.subject_id = src.rid)`, [ctx.tenantId]);
      const linked = await client.query(`update "${table}" r set workflow_instance_id = w.id from workflow_instances w
          where r.tenant_id::text = ${T} and r.workflow_instance_id is null and w.tenant_id = ${TU} and w.definition_code = '${code}' and w.subject_id = r.id::text`, [ctx.tenantId]);
      // Tasks: submit (completed), manager review, HR review; decisions follow the instance state.
      await client.query(`with m as (select id, user_id, row_number() over (order by id) - 1 n, count(*) over () c from memberships where tenant_id = ${TU}),
        i as (select w.* from workflow_instances w where w.tenant_id = ${TU} and w.definition_code = '${code}')
        insert into workflow_tasks (id, tenant_id, workflow_instance_id, workflow_step_id, step_key, assignee_membership_id, acting_for_membership_id, assignment_rule, status,
                                    decided_by_membership_id, decided_by_user_id, comment, escalation_level, due_at, decided_at, legacy_ref, created_at, updated_at)
        select ${uid("wftk", "i.id::text || ':' || s.key")}, ${TU}, i.id, st.id, s.key,
               a.id, case when ${rnd("i.id::text || s.key", 73)} < 0.15 then d.id end, s.rule, s.status, case when s.status in ('approved','rejected','completed') then a.id end,
               case when s.status in ('approved','rejected','completed') then a.user_id end,
               case s.status when 'approved' then 'Reviewed and approved' when 'rejected' then 'Not approved: policy limits' when 'completed' then 'Submitted' else null end,
               case when s.status = 'escalated' then 1 else 0 end, i.created_at + (s.pos || ' days')::interval,
               case when s.status in ('approved','rejected','completed') then i.created_at + ((s.pos - 1) || ' days 4 hours')::interval end,
               i.legacy_ref || ':' || s.key, i.created_at, i.created_at
          from i
          cross join lateral (values
            ('submit', 'requester', 'completed', 1),
            ('manager_review', 'reporting_manager', case i.state when 'in_progress' then case when i.current_step_key = 'manager_review' then case when ${rnd("i.id::text", 74)} < 0.2 then 'escalated' else 'pending' end else 'approved' end
                                                      when 'rejected' then 'rejected' when 'cancelled' then 'cancelled' else 'approved' end, 2),
            ('hr_review', 'hr_partner', case i.state when 'in_progress' then case when i.current_step_key = 'hr_review' then 'pending' else 'superseded' end
                                         when 'rejected' then 'superseded' when 'cancelled' then 'cancelled' else 'approved' end, 3)) s(key, rule, status, pos)
          join workflow_steps st on st.tenant_id = ${TU} and st.workflow_version_id = i.workflow_version_id and st.step_key = s.key
          join m a on a.n = abs(hashtext(i.id::text || s.key)) % a.c
          join m d on d.n = abs(hashtext(i.id::text || s.key || 'd')) % d.c
         where not exists (select 1 from workflow_tasks t where t.tenant_id = ${TU} and t.legacy_ref = i.legacy_ref || ':' || s.key)`, [ctx.tenantId]);
      await client.query("commit");
      instances += linked.rowCount ?? 0;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      ctx.log(`workflows: ${table} skipped (${error instanceof Error ? error.message : "error"})`);
    } finally {
      client.release();
    }
  }
  return `${tables.length} approval definitions; ${instances} record(s) linked to an instance`;
}
