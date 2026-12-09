/**
 * Weekly timesheets and field visits for the Time tracking screens (Timesheets, Field staff), seeded per tenant by
 * scripts/demo/seed-operational-records.ts inside its transaction.
 *
 * - Who: employees who can sign in (active membership) and their direct reports, so the employee "My week" / "My day"
 *   and the manager / time-office team views all have rows.
 * - Timesheets: three active projects (created once, by code) with two open tasks each; for each person the week
 *   before last is approved, last week is submitted (waiting in the manager's approval queue) and the current week
 *   holds drafts up to today. Skipped for anyone who already has time booked in the last three weeks.
 * - Field visits: two or three client visits per working day over the last five working days, with check-in and
 *   check-out coordinates near real industrial sites; older visits are verified (one flagged), today's last visit is
 *   still open for every other person. Skipped when the tenant already has field visits.
 * Values are fictitious; dates are relative to the run day in the organisation's time zone.
 */
import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { localDate } from "../../src/lib/field-visits/visits";
import { addDays, mondayOf } from "../../src/lib/timesheets/week";

const PEOPLE_LIMIT = 24;
const HISTORY_WINDOW_DAYS = 21;
const FIELD_DAYS = 5;

const unit = (...parts: Array<string | number>) => createHash("sha256").update(parts.join("|")).digest().readUInt32BE(0) / 0x1_0000_0000;
const between = (min: number, max: number, ...seed: Array<string | number>) => Math.round(min + unit(...seed) * (max - min));
const pick = <T,>(items: readonly T[], ...seed: Array<string | number>): T => items[between(0, items.length - 1, ...seed)]!;

const PROJECTS = [
  { code: "PRJ-ERP-26", name: "Plant ERP rollout", client: "Internal — Operations", costCenter: "CC-OPS-110", tasks: ["Cut-over rehearsal", "Master data cleansing"] },
  { code: "PRJ-LN3-26", name: "Line 3 automation", client: "Bharat Forge Ltd", costCenter: "CC-ENG-220", tasks: ["PLC logic review", "Commissioning support"] },
  { code: "PRJ-QA-26", name: "Supplier quality programme", client: "Mahindra & Mahindra", costCenter: "CC-QA-310", tasks: ["Supplier audit", "Corrective action follow-up"] },
] as const;

const SITES = [
  { client: "Bharat Forge Ltd", site: "Mundhwa plant", address: "Mundhwa, Pune 411036", lat: 18.5326, lng: 73.9375 },
  { client: "Mahindra & Mahindra", site: "Chakan vehicle plant", address: "MIDC Chakan, Pune 410501", lat: 18.7606, lng: 73.8636 },
  { client: "Tata Motors", site: "Pimpri works", address: "Pimpri, Pune 411018", lat: 18.6298, lng: 73.7997 },
  { client: "Thermax Ltd", site: "Bhosari unit", address: "MIDC Bhosari, Pune 411026", lat: 18.6279, lng: 73.8478 },
  { client: "Kirloskar Brothers", site: "Kirloskarvadi foundry", address: "Kirloskarvadi, Sangli 416308", lat: 17.0613, lng: 74.4409 },
  { client: "Bosch India", site: "Adugodi plant", address: "Hosur Road, Bengaluru 560030", lat: 12.9416, lng: 77.6101 },
  { client: "Ashok Leyland", site: "Ennore plant", address: "Ennore, Chennai 600057", lat: 13.2146, lng: 80.3203 },
] as const;
const PURPOSES = ["Quarterly quality audit", "Installation sign-off", "Preventive maintenance visit", "Vendor capability review", "Customer complaint investigation", "Spare parts handover"] as const;
const OUTCOMES = ["completed", "completed", "follow_up", "completed", "rescheduled"] as const;
const NOTES = ["Met the plant head; minutes shared by email.", "Two observations logged for closure next week.", "Client requested a revised quotation.", "Site access delayed by 20 minutes at the gate."] as const;

type Person = { id: string; membership: string };

/** UTC instant of a wall-clock time on a date in an IANA time zone. */
function zonedInstant(date: string, hour: number, minute: number, timeZone: string): Date {
  const guess = Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), hour, minute);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(new Date(guess));
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0);
  const asLocal = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"));
  return new Date(guess - (asLocal - guess));
}

const jitter = (value: number, ...seed: Array<string | number>) => value + (unit(...seed) - 0.5) * 0.004;

async function people(client: PoolClient, tenantId: string, fallbackMembership: string): Promise<Person[]> {
  const rows = (await client.query<{ id: string; membership: string | null }>(`
    with signed_in as (
      select m.employee_id as id, m.id as membership from memberships m
      join employees e on e.tenant_id = m.tenant_id and e.id = m.employee_id and coalesce(e.status, 'active') = 'active'
      where m.tenant_id = $1 and m.status = 'active' and m.employee_id is not null),
    reports as (
      select e.id, null::uuid as membership from employees e
      where e.tenant_id = $1 and coalesce(e.status, 'active') = 'active' and e.manager_employee_id in (select id from signed_in)
        and e.id not in (select id from signed_in))
    select id::text, membership::text from signed_in
    union all select id::text, membership::text from (select * from reports order by id limit $2) r
    limit $2`, [tenantId, PEOPLE_LIMIT])).rows;
  const seen = new Set<string>();
  return rows.filter((row) => !seen.has(row.id) && seen.add(row.id)).map((row) => ({ id: row.id, membership: row.membership ?? fallbackMembership }));
}

async function ensureProjects(client: PoolClient, tenantId: string, owner: Person, today: string): Promise<Array<{ id: string; tasks: readonly string[] }>> {
  const out: Array<{ id: string; tasks: readonly string[] }> = [];
  for (const project of PROJECTS) {
    const data = { code: project.code, name: project.name, client: project.client, employeeId: owner.id, startDate: addDays(today, -150), endDate: addDays(today, 210), budgetMinor: 4_500_000_00, costCenter: project.costCenter, description: `${project.name} — project time booking.` };
    await client.query(`insert into hrms_operation_records (tenant_id, resource, employee_id, status, data, created_by_membership_id)
      select $1, 'projects', $2, 'active', $3::jsonb, $4
      where not exists (select 1 from hrms_operation_records where tenant_id = $1 and resource = 'projects' and data->>'code' = $5)`,
    [tenantId, owner.id, JSON.stringify(data), owner.membership, project.code]);
    const row = (await client.query<{ id: string; status: string }>(`select id::text, status from hrms_operation_records where tenant_id = $1 and resource = 'projects' and data->>'code' = $2 limit 1`, [tenantId, project.code])).rows[0];
    if (!row || row.status !== "active") continue;
    for (const [index, title] of project.tasks.entries()) {
      await client.query(`insert into hrms_operation_records (tenant_id, resource, status, data, created_by_membership_id)
        select $1, 'tasks', 'in_progress', $2::jsonb, $3
        where not exists (select 1 from hrms_operation_records where tenant_id = $1 and resource = 'tasks' and data->>'projectId' = $4 and data->>'title' = $5)`,
      [tenantId, JSON.stringify({ projectId: row.id, title, tag: index === 0 ? "operations" : "research", priority: "high", assigneeEmployeeId: owner.id }), owner.membership, row.id, title]);
    }
    out.push({ id: row.id, tasks: project.tasks });
  }
  return out;
}

async function seedTimesheets(client: PoolClient, tenantId: string, who: Person[], today: string): Promise<number> {
  const owner = who[0];
  if (!owner) return 0;
  const projects = await ensureProjects(client, tenantId, owner, today);
  if (projects.length === 0) return 0;
  const thisWeek = mondayOf(today);
  const weeks = [{ start: addDays(thisWeek, -14), status: "approved" }, { start: addDays(thisWeek, -7), status: "submitted" }, { start: thisWeek, status: "draft" }] as const;
  let inserted = 0;
  for (const person of who) {
    const recent = await client.query(`select 1 from hrms_operation_records where tenant_id = $1 and resource = 'timesheets' and employee_id = $2 and data->>'workDate' >= $3 limit 1`, [tenantId, person.id, addDays(today, -HISTORY_WINDOW_DAYS)]);
    if (recent.rowCount) continue;
    const main = pick(projects, person.id, "main");
    const side = pick(projects.filter((project) => project.id !== main.id), person.id, "side");
    for (const week of weeks) {
      for (let day = 0; day < 5; day += 1) {
        const workDate = addDays(week.start, day);
        if (workDate > today) continue;
        const sideMinutes = between(0, 2, person.id, workDate, "side") * 60;
        const lines = [
          { project: main, task: pick(main.tasks, person.id, workDate), billing: "billable", minutes: 480 - sideMinutes },
          ...(sideMinutes > 0 && side ? [{ project: side, task: pick(side.tasks, person.id, workDate, "s"), billing: "non_billable", minutes: sideMinutes }] : []),
        ];
        for (const line of lines) {
          const data = { employeeId: person.id, projectId: line.project.id, workDate, minutes: line.minutes, task: line.task, billing: line.billing, ...(day === 4 && week.status !== "draft" ? { notes: pick(NOTES, person.id, week.start) } : {}) };
          await client.query(`insert into hrms_operation_records (tenant_id, resource, employee_id, parent_id, status, data, created_by_membership_id, created_at, updated_at)
            values ($1, 'timesheets', $2, $3, $4, $5::jsonb, $6, $7, $7)`,
          [tenantId, person.id, line.project.id, week.status, JSON.stringify(data), person.membership, new Date(`${workDate}T12:00:00Z`).toISOString()]);
          inserted += 1;
        }
      }
    }
  }
  return inserted;
}

async function seedFieldVisits(client: PoolClient, tenantId: string, who: Person[], today: string, timeZone: string): Promise<number> {
  const existing = await client.query(`select 1 from hrms_operation_records where tenant_id = $1 and resource = 'field_visits' limit 1`, [tenantId]);
  if (existing.rowCount) return 0;
  const days: string[] = [];
  for (let offset = 0; days.length < FIELD_DAYS && offset < FIELD_DAYS * 2; offset += 1) {
    const date = addDays(today, -offset);
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    if (weekday !== 0 && weekday !== 6) days.push(date);
  }
  let inserted = 0;
  for (const [personIndex, person] of who.entries()) {
    for (const date of days) {
      const count = between(2, 3, person.id, date, "count");
      let hour = 9;
      for (let index = 0; index < count; index += 1) {
        const site = pick(SITES.slice(0, 5), person.id, date, index);
        const stay = between(45, 110, person.id, date, index, "stay");
        const checkIn = zonedInstant(date, hour, between(0, 30, person.id, date, index), timeZone);
        const checkOut = new Date(checkIn.getTime() + stay * 60_000);
        const isToday = date === today;
        const open = isToday && index === count - 1 && personIndex % 2 === 0;
        const status = open ? "checked_in" : isToday ? "completed" : index === 1 && personIndex % 5 === 1 ? "flagged" : "verified";
        const data: Record<string, unknown> = {
          visitDate: date, clientName: site.client, siteName: site.site, siteAddress: site.address, purpose: pick(PURPOSES, person.id, date, index),
          checkInAt: checkIn.toISOString(), checkInLat: jitter(site.lat, person.id, date, index, "a"), checkInLng: jitter(site.lng, person.id, date, index, "b"), checkInAccuracyM: between(6, 40, person.id, date, index, "acc"),
        };
        if (!open) {
          Object.assign(data, {
            checkOutAt: checkOut.toISOString(), checkOutLat: jitter(site.lat, person.id, date, index, "c"), checkOutLng: jitter(site.lng, person.id, date, index, "d"), checkOutAccuracyM: between(6, 40, person.id, date, index, "acc2"),
            outcome: pick(OUTCOMES, person.id, date, index, "o"), durationMinutes: stay, notes: pick(NOTES, person.id, date, index, "n"),
          });
        }
        if (status === "flagged") Object.assign(data, { reviewReason: "Check-out location is far from the site; confirm with the client.", reviewedAt: new Date(checkOut.getTime() + 86_400_000).toISOString() });
        if (status === "verified") Object.assign(data, { reviewedAt: new Date(checkOut.getTime() + 86_400_000).toISOString() });
        await client.query(`insert into hrms_operation_records (tenant_id, resource, employee_id, status, data, created_by_membership_id, created_at, updated_at)
          values ($1, 'field_visits', $2, $3, $4::jsonb, $5, $6, $6)`, [tenantId, person.id, status, JSON.stringify(data), person.membership, checkIn.toISOString()]);
        inserted += 1;
        hour = Math.min(17, hour + 2 + Math.round(stay / 60));
        if (open) break;
      }
    }
  }
  return inserted;
}

/** Seeds both resources for one tenant inside the caller's transaction; returns log lines. */
export async function seedTimeTracking(client: PoolClient, tenantId: string, fallbackMembership: string): Promise<string[]> {
  const zone = (await client.query<{ timezone: string | null }>(`select nullif(timezone, '') as timezone from tenants where id = $1`, [tenantId])).rows[0]?.timezone;
  if (!zone) return ["time tracking skipped: organisation time zone not set"];
  const today = localDate(new Date(), zone);
  const who = await people(client, tenantId, fallbackMembership);
  if (who.length === 0) return ["time tracking skipped: no signed-in employees"];
  const timesheets = await seedTimesheets(client, tenantId, who, today);
  const visits = await seedFieldVisits(client, tenantId, who, today, zone);
  return [`weekly timesheets: ${timesheets}`, `field visits: ${visits}`];
}
