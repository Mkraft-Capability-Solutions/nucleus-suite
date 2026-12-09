import "server-only";

import { sqlClient } from "@/lib/db/index";
import { enforce, tenantTx, type Access } from "@/server/platform/access";
import {
  planReminders,
  upcomingReminders,
  type ReminderPerson,
  type UpcomingReminder,
} from "@/server/modules/engagement-broadcasts/reminder-rules";

/** Marker task type: one per tenant per day, shared by the cron tick and the on-load run. */
export const DAILY_REMINDER_TASK = "notifications.daily_reminders";

type PersonRow = {
  id: string;
  employee_code: string | null;
  first_name: string | null;
  last_name: string | null;
  date_of_birth: string | null;
  visa_expiry: string | null;
  manager_employee_id: string | null;
};

function isoDay(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

/**
 * Date of birth has two homes: the `date_of_birth` column (0024) and the person profile
 * held in `employees.metadata`. The column wins when both are present.
 */
async function reminderPopulation(access: Access): Promise<ReminderPerson[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select e.id, e.employee_code, e.first_name, e.last_name,
             coalesce(e.date_of_birth::text, e.metadata->>'dateOfBirth') as date_of_birth,
             e.metadata->>'visaExpiryDate' as visa_expiry,
             e.manager_employee_id
      from employees e
      where e.tenant_id = ${access.tenantId} and e.status = 'active'
      limit 10000
    `,
  ]);
  return (rows as PersonRow[]).map((row) => ({
    employeeId: row.id,
    employeeCode: row.employee_code ?? "",
    name: `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim() || (row.employee_code ?? "Employee"),
    dateOfBirth: isoDay(row.date_of_birth),
    visaExpiryDate: isoDay(row.visa_expiry),
    managerEmployeeId: row.manager_employee_id,
  }));
}

/** Memberships whose roles can maintain employee records - HR and the workspace owners. */
async function hrMemberships(access: Access): Promise<string[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select distinct m.id from memberships m
      join membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id
        and mr.revoked_at is null and mr.valid_from <= now() and (mr.valid_to is null or mr.valid_to > now())
      join roles r on r.id = mr.role_id and r.tenant_id = m.tenant_id and r.status = 'active'
      join role_permissions rp on rp.role_id = r.id and rp.tenant_id = m.tenant_id
      join permissions p on p.id = rp.permission_id and p.permission_key = 'employee.write' and p.status = 'active'
      where m.tenant_id = ${access.tenantId} and m.status = 'active'
    `,
  ]);
  return (rows as Array<{ id: string }>).map((row) => row.id);
}

export type ReminderRunSummary = {
  asOf: string;
  due: number;
  alreadySent: number;
  notificationsCreated: number;
  byKind: Record<string, number>;
};

/**
 * Create today's birthday and visa reminders. Idempotent: an event whose dedupe key is
 * already on a notification is skipped, so this is safe to run any number of times.
 */
export async function runDailyReminders(access: Access, asOf: string = new Date().toISOString().slice(0, 10)): Promise<ReminderRunSummary> {
  const people = await reminderPopulation(access);
  const events = planReminders(people, asOf);
  const summary: ReminderRunSummary = { asOf, due: events.length, alreadySent: 0, notificationsCreated: 0, byKind: {} };
  if (events.length === 0) return summary;

  const keys = events.map((event) => event.dedupeKey);
  const [sentRows, membershipRows] = await tenantTx(access, [
    sqlClient`
      select distinct attributes->>'dedupe_key' as key from notifications
      where tenant_id = ${access.tenantId} and attributes ? 'dedupe_key' and attributes->>'dedupe_key' = any(${keys}::text[])
    `,
    sqlClient`select id, employee_id from memberships where tenant_id = ${access.tenantId} and status = 'active' and employee_id is not null`,
  ]);
  const sent = new Set((sentRows as Array<{ key: string }>).map((row) => row.key));
  const membershipByEmployee = new Map((membershipRows as Array<{ id: string; employee_id: string }>).map((row) => [row.employee_id, row.id]));
  const hr = await hrMemberships(access);

  const rows: Array<{ m: string; a: Record<string, unknown> }> = [];
  for (const event of events) {
    if (sent.has(event.dedupeKey)) {
      summary.alreadySent += 1;
      continue;
    }
    summary.byKind[event.kind] = (summary.byKind[event.kind] ?? 0) + 1;
    const selfMembership = membershipByEmployee.get(event.employeeId) ?? null;
    const managerMembership = event.managerEmployeeId ? membershipByEmployee.get(event.managerEmployeeId) ?? null : null;
    const attributes = (audience: "self" | "manager" | "hr", message: { title: string; body: string }) => ({
      title: message.title,
      body: message.body,
      event_type: `reminder.${event.kind}`,
      read: false,
      dedupe_key: event.dedupeKey,
      audience,
      subject_employee_id: event.employeeId,
      due_date: event.dueDate,
      days_left: event.daysLeft,
      automated: true,
    });
    const recipients = new Map<string, Record<string, unknown>>();
    if (selfMembership) recipients.set(selfMembership, attributes("self", event.self));
    if (managerMembership && !recipients.has(managerMembership)) recipients.set(managerMembership, attributes("manager", event.others));
    for (const membershipId of hr) {
      if (!recipients.has(membershipId)) recipients.set(membershipId, attributes("hr", event.others));
    }
    for (const [membershipId, payload] of recipients) rows.push({ m: membershipId, a: payload });
  }
  if (rows.length > 0) {
    // One statement for the whole batch: the rows travel as a JSON array.
    await tenantTx(access, [
      sqlClient`
        insert into notifications (tenant_id, membership_id, attributes)
        select ${access.tenantId}, (entry->>'m')::uuid, entry->'a'
        from jsonb_array_elements(${JSON.stringify(rows)}::jsonb) entry
      `,
    ]);
  }
  summary.notificationsCreated = rows.length;
  return summary;
}

/**
 * Run today's reminders once per tenant per day. The marker is written first so two
 * concurrent callers cannot both run; if the run fails the marker is removed so the
 * next caller retries.
 */
export async function ensureDailyReminders(access: Access, asOf: string = new Date().toISOString().slice(0, 10)): Promise<ReminderRunSummary | null> {
  const [claimRows] = await tenantTx(access, [
    sqlClient`
      insert into scheduled_tasks (tenant_id, task_type, payload, status, completed_at)
      select ${access.tenantId}, ${DAILY_REMINDER_TASK}, ${JSON.stringify({ asOf })}::jsonb, 'succeeded', now()
      where not exists (
        select 1 from scheduled_tasks
        where tenant_id = ${access.tenantId} and task_type = ${DAILY_REMINDER_TASK} and payload->>'asOf' = ${asOf}
      )
      returning id
    `,
  ]);
  const claimed = (claimRows as Array<{ id: string }>)[0];
  if (!claimed) return null;
  try {
    return await runDailyReminders(access, asOf);
  } catch (error) {
    await tenantTx(access, [sqlClient`delete from scheduled_tasks where tenant_id = ${access.tenantId} and id = ${claimed.id}`]);
    throw error;
  }
}

export type ReminderBoard = {
  asOf: string;
  scope: "tenant" | "reporting_line" | "self";
  canRun: boolean;
  items: UpcomingReminder[];
  lastRun: string | null;
};

/**
 * What is coming up: HR sees the whole tenant, a manager their reporting line,
 * everyone else only themselves. Date of birth stays behind the same boundary.
 */
export async function listUpcomingReminders(access: Access): Promise<ReminderBoard> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const asOf = new Date().toISOString().slice(0, 10);
  const tenantWide = access.context.permissions.includes("employee.write");
  const self = access.context.employeeId ?? null;
  const people = await reminderPopulation(access);
  let visible: ReminderPerson[];
  let scope: ReminderBoard["scope"];
  if (tenantWide) {
    visible = people;
    scope = "tenant";
  } else {
    const reports = new Set<string>();
    let frontier = self ? [self] : [];
    for (let depth = 0; depth < 50 && frontier.length > 0; depth += 1) {
      const next = people.filter((person) => person.managerEmployeeId && frontier.includes(person.managerEmployeeId) && !reports.has(person.employeeId));
      next.forEach((person) => reports.add(person.employeeId));
      frontier = next.map((person) => person.employeeId);
    }
    visible = people.filter((person) => person.employeeId === self || reports.has(person.employeeId));
    scope = reports.size > 0 ? "reporting_line" : "self";
  }
  const [runRows] = await tenantTx(access, [
    sqlClient`
      select max(completed_at) as last_run from scheduled_tasks
      where tenant_id = ${access.tenantId} and task_type = ${DAILY_REMINDER_TASK}
    `,
  ]);
  const lastRun = (runRows as Array<{ last_run: unknown }>)[0]?.last_run;
  return {
    asOf,
    scope,
    canRun: tenantWide,
    items: upcomingReminders(visible, asOf),
    lastRun: lastRun ? new Date(String(lastRun)).toISOString() : null,
  };
}

/** HR-triggered run. Idempotent through the dedupe keys, so it never double-notifies. */
export async function runRemindersNow(access: Access): Promise<ReminderRunSummary> {
  enforce(access.context, "employee.write", { tenantId: access.tenantId });
  const asOf = new Date().toISOString().slice(0, 10);
  const summary = await runDailyReminders(access, asOf);
  await tenantTx(access, [
    sqlClient`
      insert into scheduled_tasks (tenant_id, task_type, payload, status, completed_at)
      select ${access.tenantId}, ${DAILY_REMINDER_TASK}, ${JSON.stringify({ asOf })}::jsonb, 'succeeded', now()
      where not exists (
        select 1 from scheduled_tasks
        where tenant_id = ${access.tenantId} and task_type = ${DAILY_REMINDER_TASK} and payload->>'asOf' = ${asOf}
      )
    `,
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId},
        'notifications.reminders_run', 'tenant', ${access.tenantId}, 'Automated reminders run on demand', ${JSON.stringify(summary)}::jsonb)
    `,
  ]);
  return summary;
}
