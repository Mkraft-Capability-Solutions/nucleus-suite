import "server-only";

import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { tenantTx, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { notify } from "./notify";
import { applyJoinerStep, evaluateJoinerGate, JOINER_CODE, JOINER_SUBJECT, linkOnboardingRecord } from "./adapters/joiner";
import * as repo from "./repository";

/**
 * In-process outbox consumer registry (plan P0.2). Each consumer handles a set of event types and is
 * deduplicated on (event id, consumer) through `outbox_consumer_receipts`: a replayed or re-leased event
 * never applies twice. A failing consumer is recorded (`failed`, attempts, last error); after
 * MAX_CONSUMER_ATTEMPTS it is `dead` and visible in the dead-letter view, where it can be replayed.
 */

export type OutboxEnvelope = { id: string; tenant_id: string; event_type: string; aggregate_type: string; aggregate_id: string; payload: Record<string, unknown>; attempts: number };
export type Consumer = { name: string; events: readonly string[]; handle(access: Access, event: OutboxEnvelope): Promise<void> };

export const MAX_CONSUMER_ATTEMPTS = 5;
/** Shift code used when the employee has no prior attendance day (same default as self-punch day creation). */
export const DEFAULT_SHIFT_CODE = "A";

const lastShift = (access: Access, employeeId: string) => sqlClient`
  coalesce((select a.assigned_shift from attendance_days a where a.tenant_id = ${access.tenantId} and a.employee_id = ${employeeId} order by a.attendance_date desc limit 1), ${DEFAULT_SHIFT_CODE})`;

const dateString = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const leaveApprovedSchema = z.object({ leaveRequestId: z.guid().optional(), employeeId: z.guid(), leaveType: z.string(), days: z.number(), startsOn: dateString, endsOn: dateString });

/** Inclusive list of ISO dates; bounded so a corrupt payload cannot fan out unbounded writes. */
export function datesBetween(startsOn: string, endsOn: string, max = 120): string[] {
  const dates: string[] = [];
  const end = Date.parse(`${endsOn}T00:00:00Z`);
  for (let cursor = Date.parse(`${startsOn}T00:00:00Z`); cursor <= end && dates.length < max; cursor += 86_400_000) dates.push(new Date(cursor).toISOString().slice(0, 10));
  return dates;
}

/* ---------------------------------------------------------------- consumers */

const workflowNotifications: Consumer = {
  name: "workflow.notifications",
  events: ["workflow.task.assigned", "workflow.task.escalated", "workflow.task.reminder", "workflow.stuck", "workflow.completed"],
  async handle(access, event) {
    const payload = event.payload;
    const code = String(payload.code ?? "");
    const processName = await processLabel(access, code);
    if (event.event_type === "workflow.completed") {
      const instance = await repo.loadInstance(access, String(payload.instanceId));
      await notify(access, { eventId: event.id, eventType: event.event_type, recipients: [instance?.requester_membership_id ?? null], message: { key: "workflow.notifications.instanceDecided", params: { process: processName, state: String(payload.state ?? "") } }, instanceId: instance?.id ?? null });
      return;
    }
    const key = event.event_type === "workflow.task.assigned" ? "taskAssigned" : event.event_type === "workflow.task.escalated" ? "taskEscalated" : event.event_type === "workflow.stuck" ? "stuck" : "taskReminder";
    const recipients = event.event_type === "workflow.stuck" ? await administrators(access) : [String(payload.assigneeMembershipId ?? "") || null];
    await notify(access, { eventId: event.id, eventType: event.event_type, recipients, message: { key: `workflow.notifications.${key}`, params: { process: processName, step: String(payload.stepName ?? payload.stepKey ?? "") } }, instanceId: String(payload.instanceId ?? "") || null });
  },
};

/** `leave.approved` -> attendance calendar: every day of the period becomes `leave` unless locked for payroll. */
const attendanceLeaveCalendar: Consumer = {
  name: "attendance.leave_calendar",
  events: ["leave.approved"],
  async handle(access, event) {
    const parsed = leaveApprovedSchema.safeParse(event.payload);
    if (!parsed.success) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "leave.approved payload lacks the leave period." });
    const days = datesBetween(parsed.data.startsOn, parsed.data.endsOn);
    await tenantTx(access, [
      sqlClient`
        insert into attendance_days (tenant_id, employee_id, attendance_date, assigned_shift, status, exception_reason)
        select ${access.tenantId}, ${parsed.data.employeeId}, d::date, ${lastShift(access, parsed.data.employeeId)}, 'leave', ${`leave:${parsed.data.leaveType}`}
        from unnest(${days}::text[]) as d
        on conflict (tenant_id, employee_id, attendance_date) do update
          set status = 'leave', exception_reason = excluded.exception_reason, updated_at = now()
          where attendance_days.locked_at is null and attendance_days.status in ('pending', 'absent', 'leave')
      `,
    ]);
  },
};

/**
 * `leave.approved` -> payroll LOP input for unpaid leave types. A type is unpaid when its
 * `leave_types.attributes.paid` is false or the tenant lists it in policy LEAVE_REQUEST/unpaid_leave_types.
 * Without a LOP pay component or a pay period for the month nothing is posted (reported, not invented).
 */
const payrollLeaveLop: Consumer = {
  name: "payroll.leave_lop",
  events: ["leave.approved"],
  async handle(access, event) {
    const parsed = leaveApprovedSchema.safeParse(event.payload);
    if (!parsed.success) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "leave.approved payload lacks the leave period." });
    const unpaidPolicy = await repo.readPolicy(access, "LEAVE_REQUEST", "unpaid_leave_types");
    const unpaidByPolicy = Array.isArray(unpaidPolicy) && unpaidPolicy.includes(parsed.data.leaveType);
    const month = parsed.data.startsOn.slice(0, 7);
    const [typeRows, componentRows, periodRows] = await tenantTx(access, [
      sqlClient`select (attributes->>'paid') as paid from leave_types where tenant_id = ${access.tenantId} and attributes->>'code' = ${parsed.data.leaveType} limit 1`,
      sqlClient`select id from pay_components where tenant_id = ${access.tenantId} and upper(attributes->>'code') in ('LOP', 'LOSS_OF_PAY') order by created_at asc limit 1`,
      sqlClient`
        select id from pay_periods where tenant_id = ${access.tenantId}
          and (attributes->>'period' = ${month}
            or (coalesce(attributes->>'start_date', attributes->>'starts_on') <= ${parsed.data.startsOn} and coalesce(attributes->>'end_date', attributes->>'ends_on') >= ${parsed.data.startsOn}))
        order by created_at desc limit 1
      `,
    ]);
    const paidFlag = (typeRows as Array<{ paid: string | null }>)[0]?.paid;
    if (!(unpaidByPolicy || paidFlag === "false")) return;
    const componentId = (componentRows as Array<{ id: string }>)[0]?.id;
    const periodId = (periodRows as Array<{ id: string }>)[0]?.id;
    if (!componentId) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "No LOP pay component is configured." });
    // The pay period for the month is opened by payroll later; retry until it exists.
    if (!periodId) throw new HttpError({ status: 503, code: "SERVICE_UNAVAILABLE", message: "The pay period for the leave month is not open yet.", retryable: true });
    await tenantTx(access, [
      sqlClient`
        insert into payroll_inputs (tenant_id, employee_id, pay_component_id, pay_period_id, attributes)
        select ${access.tenantId}, ${parsed.data.employeeId}, ${componentId}, ${periodId},
          ${JSON.stringify({ kind: "lop", days: parsed.data.days, leave_request_id: parsed.data.leaveRequestId ?? event.aggregate_id, source_event_id: event.id, period: month })}::jsonb
        where not exists (select 1 from payroll_inputs p where p.tenant_id = ${access.tenantId} and p.attributes->>'source_event_id' = ${event.id})
      `,
    ]);
  },
};

/** `attendance.day_regularized` -> the day is recomputed as present (unless locked), so payroll readiness reflects the approval. */
const attendanceRegularizedDay: Consumer = {
  name: "attendance.regularized_day",
  events: ["attendance.day_regularized"],
  async handle(access, event) {
    const parsed = z.object({ employeeId: z.guid(), date: dateString }).safeParse(event.payload);
    if (!parsed.success) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "attendance.day_regularized payload is incomplete." });
    await tenantTx(access, [
      sqlClient`
        insert into attendance_days (tenant_id, employee_id, attendance_date, assigned_shift, status, exception_reason)
        values (${access.tenantId}, ${parsed.data.employeeId}, ${parsed.data.date}::date, ${lastShift(access, parsed.data.employeeId)}, 'present', 'regularized')
        on conflict (tenant_id, employee_id, attendance_date) do update set status = 'present', exception_reason = 'regularized', updated_at = now()
          where attendance_days.locked_at is null
      `,
    ]);
  },
};

/** `employee.joined` -> joiner onboarding instance with owned, SLA'd tasks (plan P3). */
const joinerOnboarding: Consumer = {
  name: "onboarding.joiner",
  events: ["employee.joined"],
  async handle(access, event) {
    const parsed = z.object({ employeeId: z.guid() }).safeParse(event.payload);
    if (!parsed.success) throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: "employee.joined payload is incomplete." });
    const { startWorkflow } = await import("./service");
    const started = await startWorkflow(access, { code: JOINER_CODE, subjectType: JOINER_SUBJECT, subjectId: parsed.data.employeeId, requesterEmployeeId: parsed.data.employeeId, requesterMembershipId: null, context: { employeeId: parsed.data.employeeId } });
    await linkOnboardingRecord(access, { employeeId: parsed.data.employeeId, workflowInstanceId: started.instanceId, requestId: null });
  },
};

/** Joiner step side effects (asset, payroll setup, access) and the completion gate, via the owning services. */
const joinerSteps: Consumer = {
  name: "onboarding.joiner_steps",
  events: ["workflow.task.decided", "workflow.completed"],
  async handle(access, event) {
    if (event.payload.code !== JOINER_CODE) return;
    const employeeId = String(event.payload.subjectId ?? "");
    if (event.event_type === "workflow.completed") {
      await evaluateJoinerGate(access, employeeId);
      return;
    }
    await applyJoinerStep(access, { stepKey: String(event.payload.from ?? ""), employeeId, data: event.payload.data, requestId: null });
  },
};

export const CONSUMERS: readonly Consumer[] = [workflowNotifications, attendanceLeaveCalendar, payrollLeaveLop, attendanceRegularizedDay, joinerOnboarding, joinerSteps];

async function processLabel(access: Access, code: string): Promise<string> {
  const [rows] = await tenantTx(access, [sqlClient`select name from workflow_definitions where tenant_id = ${access.tenantId} and code = ${code} limit 1`]);
  return (rows as Array<{ name: string }>)[0]?.name ?? code;
}

async function administrators(access: Access): Promise<string[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select distinct m.id from memberships m
      join membership_roles mr on mr.membership_id = m.id and mr.tenant_id = m.tenant_id and mr.revoked_at is null and mr.valid_from <= now() and (mr.valid_to is null or mr.valid_to > now())
      join roles r on r.id = mr.role_id and r.tenant_id = m.tenant_id and r.status = 'active' and r.code in ('hr-admin', 'owner')
      where m.tenant_id = ${access.tenantId} and m.status = 'active'
    `,
  ]);
  return (rows as Array<{ id: string }>).map((row) => row.id);
}

/* ---------------------------------------------------------------- dispatcher */

export type ConsumerOutcome = { consumer: string; status: "succeeded" | "skipped_duplicate" | "failed" | "dead"; error?: string };

/**
 * Runs every consumer subscribed to the event exactly once. Returns per-consumer outcomes; the caller
 * (worker) re-queues the event while any consumer is `failed` and below the attempt limit.
 */
export async function dispatchToConsumers(access: Access, event: OutboxEnvelope, consumers: readonly Consumer[] = CONSUMERS): Promise<ConsumerOutcome[]> {
  const subscribed = consumers.filter((consumer) => consumer.events.includes(event.event_type));
  if (subscribed.length === 0) return [];
  const [receiptRows] = await tenantTx(access, [
    sqlClient`select consumer, status, attempts from outbox_consumer_receipts where tenant_id = ${access.tenantId} and outbox_event_id = ${event.id}`,
  ]);
  const receipts = new Map((receiptRows as Array<{ consumer: string; status: string; attempts: number }>).map((row) => [row.consumer, row]));
  const outcomes: ConsumerOutcome[] = [];
  for (const consumer of subscribed) {
    const prior = receipts.get(consumer.name);
    if (prior?.status === "succeeded" || prior?.status === "dead") {
      outcomes.push({ consumer: consumer.name, status: prior.status === "dead" ? "dead" : "skipped_duplicate" });
      continue;
    }
    try {
      await consumer.handle(access, event);
      await tenantTx(access, [
        sqlClient`
          insert into outbox_consumer_receipts (tenant_id, outbox_event_id, consumer, status, attempts)
          values (${access.tenantId}, ${event.id}, ${consumer.name}, 'succeeded', ${(prior?.attempts ?? 0) + 1})
          on conflict (tenant_id, outbox_event_id, consumer) do update set status = 'succeeded', attempts = excluded.attempts, last_error = null, processed_at = now()
        `,
      ]);
      outcomes.push({ consumer: consumer.name, status: "succeeded" });
    } catch (error) {
      const attempts = (prior?.attempts ?? 0) + 1;
      const permanent = error instanceof HttpError && error.status < 500 && error.status !== 408 && error.status !== 429;
      const status = permanent || attempts >= MAX_CONSUMER_ATTEMPTS ? "dead" : "failed";
      const message = (error instanceof Error ? error.message : "Consumer failed.").slice(0, 500);
      await tenantTx(access, [
        sqlClient`
          insert into outbox_consumer_receipts (tenant_id, outbox_event_id, consumer, status, attempts, last_error)
          values (${access.tenantId}, ${event.id}, ${consumer.name}, ${status}, ${attempts}, ${message})
          on conflict (tenant_id, outbox_event_id, consumer) do update set status = excluded.status, attempts = excluded.attempts, last_error = excluded.last_error, processed_at = now()
        `,
      ]);
      outcomes.push({ consumer: consumer.name, status, error: message });
    }
  }
  return outcomes;
}

export async function listDeadLetters(access: Access, limit = 100) {
  const [rows] = await tenantTx(access, [
    sqlClient`
      select r.id, r.outbox_event_id, r.consumer, r.status, r.attempts, r.last_error, r.processed_at, o.event_type, o.aggregate_type, o.aggregate_id
      from outbox_consumer_receipts r join transactional_outbox o on o.tenant_id = r.tenant_id and o.id = r.outbox_event_id
      where r.tenant_id = ${access.tenantId} and r.status <> 'succeeded'
      order by r.processed_at desc limit ${Math.min(Math.max(limit, 1), 200)}
    `,
  ]);
  return rows as Array<Record<string, unknown>>;
}

/** Replays one dead-lettered (event, consumer) pair: resets the receipt and re-queues the event. */
export async function replayDeadLetter(access: Access, receiptId: string): Promise<{ replayed: boolean }> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      with reset as (
        delete from outbox_consumer_receipts where tenant_id = ${access.tenantId} and id = ${receiptId} and status <> 'succeeded' returning outbox_event_id
      )
      update transactional_outbox o set status = 'pending', available_at = now(), lease_owner = null
      from reset where o.tenant_id = ${access.tenantId} and o.id = reset.outbox_event_id
      returning o.id
    `,
  ]);
  return { replayed: (rows as unknown[]).length > 0 };
}
