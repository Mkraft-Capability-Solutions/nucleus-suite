/**
 * Volume phase, attendance: a day row for every calendar day of the 12 months, punches and rule-engine results for every working day,
 * about 90% present with late arrivals, short days, unplanned absences, approved-leave days and regularizations.
 * Results are computed by the application's own attendance rule engine (computeVpAttendance), never typed in.
 */
import type { PoolClient } from "pg";
import { computeVpAttendance, type ShiftWindow } from "../../../src/server/vp/policy";
import { addDays, chunks, daysBetween, dow, inTenantTx, knob, monthEnd, monthStart, rngFor, toDate, TU, volumeId, type Ctx } from "./core";

const SHIFT_CODE = "GEN";
const SHIFT_HOURS = 9;
const SHIFT_START_MIN = 9 * 60;
const SHIFT_MINUTES = SHIFT_HOURS * 60;
const WINDOW: ShiftWindow = { code: SHIFT_CODE, earliestMinute: 7 * 60, latestMinute: 11 * 60, durationMinutes: SHIFT_MINUTES };
const LUNCH_START_MIN = 13 * 60;
const SOURCES = ["biometric", "mobile", "web"] as const;
/** Shares of working days (cumulative rolls over one uniform draw): unplanned absence, then short (half) day. */
/** Share of working days present (default 93.5%); the absent / half-day split keeps the original 54:46 ratio. */
export const DEFAULT_PRESENCE_RATE = 0.935;
const ABSENT_SHARE = 0.54;
const P_ABSENT = (1 - knob("PRESENCE_RATE", DEFAULT_PRESENCE_RATE)) * ABSENT_SHARE;
const P_HALF = (1 - knob("PRESENCE_RATE", DEFAULT_PRESENCE_RATE)) * (1 - ABSENT_SHARE);
const P_LATE = 0.14;
const P_OVERTIME = 0.06;
const P_REGULARIZE_LATE = 0.12;
const P_REGULARIZE_ABSENT = 0.08;
const MANAGER_LEVEL = 4;
const PRESENT_SPAN_MIN = 8.6 * 60;
const BATCH = 4000;
const REGULARIZATION_REASONS = ["Forgot to punch out", "Biometric device not responding", "Worked from client site", "Network issue during punch", "Missed punch while in a meeting"] as const;

type Employee = { id: string; joining: string; lwd: string | null; level: number };
type ExistingDay = { id: string; status: string; gross: number; brk: number; hasPunches: boolean; ownPunches: boolean };

const hhmm = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** The rule engine reads 12-hour clock text such as "09:05 AM". */
const clock12 = (min: number) => { const h = Math.floor(min / 60) % 24; return `${String(h % 12 === 0 ? 12 : h % 12).padStart(2, "0")}:${String(min % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`; };

type DayRow = { id: string; eid: string; date: string; gross: number; prod: number; brk: number; ot: number; status: string; reason: string | null };
type PunchRow = { id: string; day: string; date: string; minute: number; type: string; source: string; device: string };
type ResultRow = { id: string; day: string; eid: string; date: string; gross: number; brk: number; net: number; ot: number; status: string; reason: string; inferred: string | null; why: string | null; trace: string };
type RegRow = { entry: string; reg: string; exc: string | null; eid: string; date: string; attrs: string; exAttrs: string | null };

export async function attendance(ctx: Ctx): Promise<string> {
  const rules = (await ctx.pool.query<{ id: string }>(`select id::text from vp_rule_sets where tenant_id = $1 and status = 'approved' order by effective_from, version limit 1`, [ctx.tenantId])).rows[0];
  if (!rules) throw new Error("No approved vp_rule_set for the company (apply master data first).");
  const totals = { days: 0, punches: 0, results: 0, regs: 0 };
  for (const month of ctx.months) {
    const t = await inTenantTx(ctx, (db) => attendanceMonth(ctx, db, month, rules.id));
    totals.days += t.days; totals.punches += t.punches; totals.results += t.results; totals.regs += t.regs;
    ctx.log(`${month}: +${t.days} days, +${t.punches} punches, +${t.results} results, +${t.regs} regularizations`);
  }
  return `+${totals.days} day rows, +${totals.punches} punches, +${totals.results} results, +${totals.regs} regularizations`;
}

async function attendanceMonth(ctx: Ctx, db: PoolClient, month: string, ruleSetId: string) {
  const from = monthStart(month) < ctx.windowStart ? ctx.windowStart : monthStart(month);
  const lastDay = addDays(ctx.today, -1);
  const to = monthEnd(month) < lastDay ? monthEnd(month) : lastDay;
  if (from > to) return { days: 0, punches: 0, results: 0, regs: 0 };

  const employees = (await db.query<{ id: string; joining: string; lwd: string | null; level: number }>(`
    select e.id::text, e.joining_date::text joining, coalesce(e.designation_level, 1) "level",
           (select max((oc.attributes->>'last_working_day'))::text from offboarding_cases oc join employments em on em.tenant_id = oc.tenant_id and em.id = oc.employment_id
             where em.tenant_id = e.tenant_id and em.employee_id = e.id and oc.attributes->>'source' = 'volume_seed') lwd
      from employees e where e.tenant_id = ${TU} and e.joining_date <= $3::date and $2::date <= $3::date order by e.employee_code`, [ctx.tenantId, from, to])).rows as Employee[];
  const holidays = new Set((await db.query<{ d: string }>(`select attributes->>'holiday_date' d from holidays where tenant_id = ${TU}`, [ctx.tenantId])).rows.map((r) => r.d));
  const leaveDays = new Set((await db.query<{ k: string }>(`select lr.employee_id::text || ':' || to_char(d, 'YYYY-MM-DD') k from leave_requests lr
      cross join lateral generate_series(greatest(lr.starts_on, $2::date), least(lr.ends_on, $3::date), interval '1 day') d
     where lr.tenant_id = ${TU} and lr.status = 'approved' and lr.starts_on <= $3::date and lr.ends_on >= $2::date`, [ctx.tenantId, from, to])).rows.map((r) => r.k));
  const existing = new Map<string, ExistingDay>();
  for (const r of (await db.query<{ k: string; id: string; status: string; gross: number; brk: number; n: number }>(`
    select a.employee_id::text || ':' || to_char(a.attendance_date, 'YYYY-MM-DD') k, a.id::text, a.status, coalesce(a.gross_span_minutes, 0) gross, coalesce(a.break_minutes, 0) brk,
           (select count(*)::int from attendance_punches p where p.tenant_id = a.tenant_id and p.attendance_day_id = a.id) n
      from attendance_days a where a.tenant_id = ${TU} and a.attendance_date between $2::date and $3::date`, [ctx.tenantId, from, to])).rows) {
    existing.set(r.k, { id: r.id, status: r.status, gross: r.gross, brk: r.brk, hasPunches: r.n > 0, ownPunches: r.n > 0 && r.id === volumeId(ctx.tenantId, "ad", r.k) });
  }

  const days: DayRow[] = []; const punches: PunchRow[] = []; const results: ResultRow[] = []; const regs: RegRow[] = [];
  const lateCount = new Map<string, number>();
  for (const e of employees) {
    for (let date = from < e.joining ? e.joining : from; date <= to; date = addDays(date, 1)) {
      if (e.lwd && date > e.lwd) break;
      const key = `${e.id}:${date}`;
      const ex = existing.get(key);
      const dayId = ex?.id ?? volumeId(ctx.tenantId, "ad", key);
      const r = rngFor(`${ctx.tenantId}:att:${key}`);
      const weekly = dow(date) === 0;
      const holiday = holidays.has(date);
      if (weekly || holiday) {
        if (!ex) days.push({ id: dayId, eid: e.id, date, gross: 0, prod: 0, brk: 0, ot: 0, status: weekly ? "rest_day" : "holiday", reason: null });
        continue;
      }
      const onLeave = leaveDays.has(key);
      if (ex ? ex.status === "leave" : onLeave) { if (!ex) days.push({ id: dayId, eid: e.id, date, gross: 0, prod: 0, brk: 0, ot: 0, status: "leave", reason: "Approved leave" }); continue; }
      // Decide the day's shape. Existing rows keep their stored status; new rows are drawn.
      const roll = r(); const lateRoll = r(); const otRoll = r(); const regRoll = r(); const jitter = Math.floor(r() * 21) - 10;
      let status = ex?.status ?? (roll < P_ABSENT ? "absent" : roll < P_ABSENT + P_HALF ? "half_day" : "present");
      const regularized = (status === "absent" && !ex && regRoll < P_REGULARIZE_ABSENT);
      if (status === "absent" && !regularized) {
        if (!ex) days.push({ id: dayId, eid: e.id, date, gross: 0, prod: 0, brk: 0, ot: 0, status: "absent", reason: "No punches recorded" });
        results.push({ id: volumeId(ctx.tenantId, "vr", dayId), day: dayId, eid: e.id, date, gross: 0, brk: 0, net: 0, ot: 0, status: "absent", reason: "No punches recorded", inferred: null, why: null, trace: JSON.stringify({ source: "volume_seed", punches: 0 }) });
        continue;
      }
      if (regularized) status = "present";
      if (ex && ex.hasPunches && !ex.ownPunches) {
        // Another process already recorded punches for this day: keep them; only the derived result is added below if missing.
      }
      const late = lateRoll < P_LATE ? 6 + Math.floor(r() * 50) : 0;
      const inMin = Math.max(WINDOW.earliestMinute, SHIFT_START_MIN + (late || jitter));
      const lunchOut = LUNCH_START_MIN + Math.floor(r() * 30);
      const lunchLen = ex && ex.brk > 0 ? ex.brk : 30 + Math.floor(r() * 31);
      let span: number;
      if (ex && ex.gross > 0) span = ex.gross;
      else if (status === "half_day") span = 5 * 60 + Math.floor(r() * 60) + lunchLen;
      else span = PRESENT_SPAN_MIN + lunchLen + Math.floor(r() * 40) + (otRoll < P_OVERTIME ? 60 + Math.floor(r() * 90) : 0);
      const outMin = inMin + span;
      if (!(lunchOut > inMin + 60 && lunchOut + lunchLen < outMin - 30)) continue;
      const times = [inMin, lunchOut, lunchOut + lunchLen, outMin];
      const types = ["in", "out", "in", "out"];
      const lateIndex = (lateCount.get(`${e.id}`) ?? 0);
      const engine = computeVpAttendance({
        punches: times.map((m, i) => ({ type: types[i] as "in" | "out", at: clock12(m) })), assignedShift: SHIFT_CODE, windows: [WINDOW], shiftHours: SHIFT_HOURS,
        approvedGatePassMinutes: 0, otPolicy: e.level <= 2 ? "all-days" : "rest-holiday-only", dayType: "working", minutesLate: late, lateOccurrencesThisMonth: lateIndex,
        assistantManagerOrAbove: e.level >= MANAGER_LEVEL, workedPast3AmPreviousDay: false, firstPunchIso: `${date}T${hhmm(inMin)}:00+05:30`,
      });
      if (late > 15) lateCount.set(e.id, lateIndex + 1);
      const physical = ex ? ex.status : engine.status === "Present" ? "present" : engine.status === "Half day" ? "half_day" : "absent";
      if (!ex) days.push({ id: dayId, eid: e.id, date, gross: engine.grossSpanMinutes, prod: engine.productiveMinutes, brk: engine.breakMinutes, ot: engine.payableOtMinutes, status: physical, reason: late > 15 ? `Late by ${late} minutes` : null });
      if (!ex || !ex.hasPunches || ex.ownPunches) {
        const source = SOURCES[Math.floor(r() * SOURCES.length)]!;
        times.forEach((m, i) => punches.push({ id: volumeId(ctx.tenantId, "ap", `${dayId}:${i}`), day: dayId, date, minute: m, type: types[i]!, source, device: source === "biometric" ? `GATE-${1 + Math.floor(r() * 3)}` : source }));
      }
      results.push({
        id: volumeId(ctx.tenantId, "vr", dayId), day: dayId, eid: e.id, date, gross: engine.grossSpanMinutes, brk: engine.breakMinutes, net: engine.productiveMinutes, ot: engine.payableOtMinutes,
        status: physical === "half_day" ? "half_day" : physical === "absent" ? "absent" : "present", reason: engine.statusReason, inferred: engine.inferred, why: engine.reason,
        trace: JSON.stringify({ source: "volume_seed", late_minutes: late, punches: times.map(hhmm), rule: engine.statusReason }),
      });
      const wantsReg = regularized || (late > 15 && regRoll < P_REGULARIZE_LATE);
      if (wantsReg && physical !== "absent") {
        const age = daysBetween(date, ctx.today);
        const decided = age > 14;
        const kind = regularized ? "missing-punch" : "break-correct";
        const regStatus = !decided ? "submitted" : regRoll < 0.08 ? "rejected" : "approved";
        const attrs = { employee_id: e.id, date, kind, reason: REGULARIZATION_REASONS[Math.floor(r() * REGULARIZATION_REASONS.length)], claimed_in: hhmm(inMin), claimed_out: hhmm(outMin), status: regStatus, source: "volume_seed", ...(decided ? { decided_by: "system" } : {}) };
        regs.push({ entry: volumeId(ctx.tenantId, "ae", key), reg: volumeId(ctx.tenantId, "ar", key), exc: regStatus === "submitted" ? volumeId(ctx.tenantId, "ax", key) : null, eid: e.id, date, attrs: JSON.stringify(attrs),
          exAttrs: regStatus === "submitted" ? JSON.stringify({ date, exception_type: regularized ? "missing_punch" : "late_arrival", severity: "low", detail: regularized ? "Punch missing; regularization submitted" : `Late arrival by ${late} minutes`, status: "open", source: "volume_seed" }) : null });
      }
    }
  }

  let nDays = 0; let nPunch = 0; let nRes = 0; let nReg = 0;
  for (const part of chunks(days, BATCH)) {
    nDays += (await db.query(`insert into attendance_days (id, tenant_id, employee_id, attendance_date, assigned_shift, gross_span_minutes, productive_minutes, break_minutes, payable_ot_minutes, status, exception_reason, created_at, updated_at)
      select u.id, ${TU}, u.eid, u.d, '${SHIFT_CODE}', u.gross, u.prod, u.brk, u.ot, u.status, u.reason, (u.d + time '23:30') at time zone $2::text, (u.d + time '23:30') at time zone $2::text
        from unnest($3::uuid[], $4::uuid[], $5::date[], $6::int[], $7::int[], $8::int[], $9::int[], $10::text[], $11::text[]) u(id, eid, d, gross, prod, brk, ot, status, reason)
      on conflict do nothing`, [ctx.tenantId, ctx.timezone, part.map((x) => x.id), part.map((x) => x.eid), part.map((x) => x.date), part.map((x) => x.gross), part.map((x) => x.prod), part.map((x) => x.brk), part.map((x) => x.ot), part.map((x) => x.status), part.map((x) => x.reason)])).rowCount ?? 0;
  }
  for (const part of chunks(punches, BATCH)) {
    nPunch += (await db.query(`insert into attendance_punches (id, tenant_id, attendance_day_id, punched_at, type, source, device_reference, created_at, updated_at)
      select u.id, ${TU}, u.day, (u.d + u.m * interval '1 minute') at time zone $2::text, u.type, u.source, u.device, (u.d + u.m * interval '1 minute') at time zone $2::text, (u.d + u.m * interval '1 minute') at time zone $2::text
        from unnest($3::uuid[], $4::uuid[], $5::date[], $6::int[], $7::text[], $8::text[], $9::text[]) u(id, day, d, m, type, source, device)
        where exists (select 1 from attendance_days a where a.id = u.day)
      on conflict do nothing`, [ctx.tenantId, ctx.timezone, part.map((x) => x.id), part.map((x) => x.day), part.map((x) => x.date), part.map((x) => x.minute), part.map((x) => x.type), part.map((x) => x.source), part.map((x) => x.device)])).rowCount ?? 0;
  }
  for (const part of chunks(results, BATCH)) {
    nRes += (await db.query(`insert into vp_attendance_results (id, tenant_id, attendance_day_id, employee_id, attendance_date, assigned_shift_code, inferred_shift_code, inference_reason, rule_set_id, day_type, status, status_reason, gross_minutes, break_minutes, net_minutes, payable_ot_minutes, trace, computed_at)
      select u.id, ${TU}, u.day, u.eid, u.d, '${SHIFT_CODE}', u.inferred, u.why, $3::uuid, 'working', u.status, u.rs, u.gross, u.brk, u.net, u.ot, u.trace::jsonb, (u.d + time '23:45') at time zone $2::text
        from unnest($4::uuid[], $5::uuid[], $6::uuid[], $7::date[], $8::text[], $9::text[], $10::text[], $11::text[], $12::int[], $13::int[], $14::int[], $15::int[], $16::text[]) u(id, day, eid, d, inferred, why, status, rs, gross, brk, net, ot, trace)
        where exists (select 1 from attendance_days a where a.id = u.day and a.tenant_id = ${TU})
      on conflict do nothing`, [ctx.tenantId, ctx.timezone, ruleSetId, ...columnsOf(part)])).rowCount ?? 0;
  }
  for (const part of chunks(regs, BATCH)) {
    await db.query(`insert into attendance_entries (id, tenant_id, attendance_policy_id, employee_id, attributes, created_at, updated_at)
      select u.entry, ${TU}, (select id from attendance_policies where tenant_id = ${TU} order by (attributes->>'code' = 'STD') desc, created_at limit 1), u.eid, jsonb_build_object('date', to_char(u.d, 'YYYY-MM-DD'), 'source', 'volume_seed'), u.d, u.d
        from unnest($2::uuid[], $3::uuid[], $4::date[]) u(entry, eid, d) on conflict do nothing`, [ctx.tenantId, part.map((x) => x.entry), part.map((x) => x.eid), part.map((x) => x.date)]);
    nReg += (await db.query(`insert into attendance_regularizations (id, tenant_id, attendance_entry_id, attributes, created_at, updated_at)
      select u.reg, ${TU}, u.entry, u.attrs::jsonb, u.d, u.d from unnest($2::uuid[], $3::uuid[], $4::text[], $5::date[]) u(reg, entry, attrs, d) on conflict do nothing`,
      [ctx.tenantId, part.map((x) => x.reg), part.map((x) => x.entry), part.map((x) => x.attrs), part.map((x) => x.date)])).rowCount ?? 0;
    const ex = part.filter((x) => x.exc && x.exAttrs);
    if (ex.length) await db.query(`insert into attendance_exceptions (id, tenant_id, attendance_entry_id, employee_id, attributes, created_at, updated_at)
      select u.id, ${TU}, u.entry, u.eid, u.attrs::jsonb, u.d, u.d from unnest($2::uuid[], $3::uuid[], $4::uuid[], $5::text[], $6::date[]) u(id, entry, eid, attrs, d) on conflict do nothing`,
      [ctx.tenantId, ex.map((x) => x.exc), ex.map((x) => x.entry), ex.map((x) => x.eid), ex.map((x) => x.exAttrs), ex.map((x) => x.date)]);
  }
  return { days: nDays, punches: nPunch, results: nRes, regs: nReg };
}

function columnsOf(part: ResultRow[]): unknown[] {
  return [part.map((x) => x.id), part.map((x) => x.day), part.map((x) => x.eid), part.map((x) => x.date), part.map((x) => x.inferred), part.map((x) => x.why), part.map((x) => x.status), part.map((x) => x.reason),
    part.map((x) => x.gross), part.map((x) => x.brk), part.map((x) => x.net), part.map((x) => x.ot), part.map((x) => x.trace)];
}
void toDate;
