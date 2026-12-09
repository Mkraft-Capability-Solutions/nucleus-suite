/**
 * Reconciliation of the attendance computation against the workbook's expected result (21_Expected_Attendance).
 *
 * The computation is the application's own: `inferShift` (auto shift capture), `analyzePunchDay` and `attendanceStatus` (net minutes, break,
 * gate-pass credit, overtime, half-day / absent thresholds) and `evaluateLateArrival` (grace, the third-late allowance, grade exemption,
 * long-night relief). It runs on the raw punch events (29_punch_events), never on the expected rows. Rows the engine disagrees with are
 * reported as defects of the product (as 00_README step 3 asks); nothing is adjusted to make them match.
 */
import { inferShift } from "../../src/server/attendance/core/timeOfficeEngine";
import { isOTEligible, resolveDayType } from "../../src/server/attendance/core/workCalendarService";
import { analyzePunchDay, attendanceStatus, evaluateLateArrival, type AttendanceStatus } from "../../src/lib/hr-rules";
import type { MasterData } from "./sheet-reader";
import type { Row } from "./sheet-schema";

const s = (v: unknown): string => String(v ?? "");
/** Longest span (hours) of a shift the status thresholds exist for. */
const SHIFT_HOURS: readonly number[] = [8, 9, 10, 12];
const GRACE_MINUTES = 15;
/** A finish later than this clock time (minutes after midnight) the next calendar day grants long-night relief. */
const LONG_NIGHT_AFTER = 3 * 60;

export type Computed = { employee: string; date: string; dayType: string; assigned: string; applied: string; status: AttendanceStatus; gross: number; productive: number; breakMinutes: number; gatePass: number; overtime: number; lateBy: number; relief: boolean };
export type Mismatch = { record: string; employee: string; date: string; field: string; expected: string; actual: string; note: string };
export type Reconciliation = {
  expectedRows: number; withPunches: number; calendarRows: Record<string, number>; computed: Computed[];
  calendarMatched: number; statusMatched: number; netMatched: number; overtimeMatched: number; fullyMatched: number; mismatches: Mismatch[]; byField: Record<string, number>;
};

const clock12 = (hhmm: string): string => { const [h, m] = hhmm.split(":").map(Number); return `${h! % 12 === 0 ? 12 : h! % 12}:${String(m).padStart(2, "0")} ${h! >= 12 ? "PM" : "AM"}`; };
const minutesOf = (hhmm: string): number => { const [h, m] = hhmm.split(":").map(Number); return h! * 60 + m!; };
const monthOf = (d: string): string => d.slice(0, 7);

const OT_RULE: Readonly<Record<string, string>> = { all: "all", none: "none", restdayholidayonly: "restday_holiday_only" };
const DAY_LABEL: Readonly<Record<string, string>> = { working: "Working", weekly_off: "Weekly Off", holiday: "Holiday" };

/** Day type and OT rule of an employee on a date, through the application's work-calendar functions. */
function calendarOf(data: MasterData): (employee: string, date: string) => { dayType: string; otRule: string } {
  const t = data.tabs;
  const classes = new Map((t["05_worker_classes"] ?? []).map((c) => [s(c.code), c]));
  const arch = new Map((t["11_employee_archetypes"] ?? []).map((a) => [s(a.code), a]));
  return (employee, date) => {
    const a = arch.get(employee);
    const c = classes.get(s(a?.worker_class));
    const holidays = (t["08_holidays"] ?? []).filter((h) => s(h.date) === date && s(h.applicable_locations).split(",").map((x) => x.trim()).includes(s(a?.location))).map((h) => ({ date: s(h.date), name: s(h.name) }));
    const otRule = a?.ot_eligible === "N" ? "none" : OT_RULE[s(c?.overtime_eligibility).toLowerCase().replace(/[^a-z]/g, "")] ?? "none";
    const day = resolveDayType({ dateStr: date, holidays, employeeOverrides: { has_rest_days: s(a?.rest_day_applicable ?? c?.has_rest_days) === "Y" }, workerCategory: { has_rest_days: s(c?.has_rest_days) === "Y", wage_type: s(c?.wage_type).toLowerCase(), ot_eligibility: otRule } });
    return { dayType: day.day_type, otRule };
  };
}

/** The app's attendance computation over the raw punches of a company slice. */
export function computeDays(data: MasterData): Computed[] {
  const t = data.tabs;
  const shifts = new Map((t["06_shifts"] ?? []).map((r) => [s(r.code), r]));
  const rules = Object.fromEntries((t["06_shifts"] ?? []).filter((r) => r.window_earliest && r.window_latest).map((r) => [s(r.code), { id: s(r.code), name: s(r.name), start_time: s(r.start), end_time: s(r.end), duration_minutes: Number(r.duration_min), grace_in_minutes: GRACE_MINUTES, half_day_minutes: Number(r.half_day_below_min), absent_minutes: Number(r.absent_below_min), window: { earliest_in: s(r.window_earliest), latest_in: s(r.window_latest) } }]));
  const designationOf = new Map((t["04_designations"] ?? []).map((r) => [s(r.code), r]));
  const exempt = new Map((t["11_employee_archetypes"] ?? []).map((a) => [s(a.code), designationOf.get(s(a.designation))?.exempt_grace === "Y"]));
  const assignedOf = new Map((t["30_expected_attendance"] ?? []).map((r) => [`${s(r.employee)}|${s(r.date)}`, s(r.shift_assigned)]));
  const gate = new Map<string, number>();
  for (const g of t["23_gate_passes"] ?? []) if (/^approved/i.test(s(g.status)) && /^personal/i.test(s(g.type))) gate.set(`${s(g.employee)}|${s(g.date)}`, (gate.get(`${s(g.employee)}|${s(g.date)}`) ?? 0) + Number(g.minutes));
  const days = new Map<string, Row[]>();
  for (const p of t["29_punch_events"] ?? []) { const k = `${s(p.employee)}|${s(p.date)}`; (days.get(k) ?? days.set(k, []).get(k)!).push(p); }
  const calendar = calendarOf(data);
  const late = new Map<string, number>();
  const lastOutAfterNight = new Map<string, boolean>();
  const out: Computed[] = [];
  for (const [key, punches] of [...days.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const [employee, date] = key.split("|") as [string, string];
    const sorted = punches.slice().sort((a, b) => s(a.event).localeCompare(s(b.event)));
    const first = s(sorted[0]!.time);
    const assigned = assignedOf.get(key) ?? [...shifts.keys()][0]!;
    // Windows of neighbouring shifts overlap: the assigned shift is tried first, so a punch inside its own window keeps the assignment.
    const tried = assigned in rules ? { [assigned]: rules[assigned]!, ...rules } : rules;
    const applied = Object.keys(rules).length ? inferShift(first, assigned, tried).shift_id : assigned;
    const shift = shifts.get(applied) ?? shifts.get(assigned)!;
    const shiftMinutes = Number(shift.duration_min);
    const hours = shiftMinutes / 60;
    const gatePass = gate.get(key) ?? 0;
    const trace = analyzePunchDay({ punches: sorted.map((p) => ({ type: s(p.direction).toLowerCase() as "in" | "out", at: clock12(s(p.time)) })), shiftMinutes, approvedGatePassMinutes: gatePass, overtimeBasis: "productive" });
    let status: AttendanceStatus = SHIFT_HOURS.includes(hours) ? attendanceStatus(hours as 8 | 9 | 10 | 12, trace.productiveMinutes) : trace.productiveMinutes >= shiftMinutes / 2 ? "Present" : "Absent";
    const lateBy = Math.max(0, minutesOf(first) - minutesOf(s(shift.start)));
    const monthKey = `${employee}|${monthOf(date)}`;
    const prev = new Date(`${date}T00:00:00Z`); prev.setUTCDate(prev.getUTCDate() - 1);
    const relief = lastOutAfterNight.get(`${employee}|${prev.toISOString().slice(0, 10)}`) ?? false;
    if (status === "Present" && lateBy > GRACE_MINUTES) {
      const verdict = evaluateLateArrival({ minutesLate: lateBy, lateOccurrencesThisMonth: late.get(monthKey) ?? 0, assistantManagerOrAbove: exempt.get(employee) ?? false, workedPast3AmPreviousDay: relief });
      status = verdict.status;
      if (!relief && !(exempt.get(employee) ?? false)) late.set(monthKey, (late.get(monthKey) ?? 0) + 1);
    }
    const lastPunch = sorted[sorted.length - 1]!;
    lastOutAfterNight.set(key, s(lastPunch.punch_date) > date && minutesOf(s(lastPunch.time)) >= LONG_NIGHT_AFTER);
    const cal = calendar(employee, date);
    // Overtime: eligibility and day type from the work calendar; rest-day / holiday work is paid as overtime for the whole credited span.
    const eligible = isOTEligible({ dayType: cal.dayType, workerCategory: { ot_eligibility: cal.otRule }, workerCategoryCode: "" });
    const overtime = !eligible ? 0 : cal.dayType === "working" ? trace.overtimeMinutes : trace.productiveMinutes;
    out.push({ employee, date, dayType: cal.dayType, assigned, applied, status, gross: trace.grossSpanMinutes, productive: trace.productiveMinutes, breakMinutes: trace.breakMinutes, gatePass, overtime, lateBy, relief });
  }
  return out;
}

export const bucketOf = (status: string): string => (/^present|worked/i.test(status) ? "Present" : /^half/i.test(status) ? "Half day" : /^absent/i.test(status) ? "Absent" : status);

/** Compares the engine's days with the expected rows. */
export function reconcile(data: MasterData): Reconciliation {
  const expected = data.tabs["30_expected_attendance"] ?? [];
  const computed = computeDays(data);
  const cal = calendarOf(data);
  const by = new Map(computed.map((c) => [`${c.employee}|${c.date}`, c]));
  const r: Reconciliation = { expectedRows: expected.length, withPunches: 0, calendarRows: {}, computed, calendarMatched: 0, statusMatched: 0, netMatched: 0, overtimeMatched: 0, fullyMatched: 0, mismatches: [], byField: {} };
  for (const e of expected) {
    const c = by.get(`${s(e.employee)}|${s(e.date)}`);
    if (!c) {
      const k = s(e.expected_status); r.calendarRows[k] = (r.calendarRows[k] ?? 0) + 1;
      const want = /^on leave$/i.test(s(e.day_type)) ? "Working" : s(e.day_type);
      const got = DAY_LABEL[cal(s(e.employee), s(e.date)).dayType] ?? "";
      if (got === want) r.calendarMatched += 1; else r.mismatches.push({ record: s(e.record), employee: s(e.employee), date: s(e.date), field: "day type", expected: want, actual: got, note: "no punches" });
      continue;
    }
    r.withPunches += 1;
    const miss = (field: string, expectedV: string, actual: string, note = "") => { r.byField[field] = (r.byField[field] ?? 0) + 1; r.mismatches.push({ record: s(e.record), employee: s(e.employee), date: s(e.date), field, expected: expectedV, actual, note }); };
    let ok = true;
    if (bucketOf(s(e.expected_status)) === c.status) r.statusMatched += 1; else { ok = false; miss("status", s(e.expected_status), c.status, s(e.note).slice(0, 60)); }
    if (Number(e.net_minutes) === c.productive) r.netMatched += 1; else { ok = false; miss("net minutes", String(e.net_minutes), String(c.productive)); }
    if (Number(e.overtime_minutes) === c.overtime) r.overtimeMatched += 1; else { ok = false; const rule = cal(s(e.employee), s(e.date)).otRule; miss("overtime minutes", String(e.overtime_minutes), String(c.overtime), `${s(e.day_type)}; sheet 21 OT eligibility ${s(e.ot_eligibility)}, employee rule ${rule}${(!s(e.ot_eligibility) || /none/i.test(s(e.ot_eligibility))) && rule !== "none" ? " (workbook inconsistency: sheet 12 marks the employee OT-eligible)" : ""}`); }
    if (s(e.day_type) !== (DAY_LABEL[c.dayType] ?? "")) { ok = false; miss("day type", s(e.day_type), DAY_LABEL[c.dayType] ?? c.dayType); }
    if (s(e.shift_applied) !== c.applied) { ok = false; miss("shift applied", s(e.shift_applied), c.applied); }
    if (ok) r.fullyMatched += 1;
  }
  return r;
}

export function printReconciliation(log: (m: string) => void, r: Reconciliation, detail = 12): void {
  log(`attendance reconciliation: ${r.expectedRows} expected rows; ${r.withPunches} computed from punches; rows without punches (status from calendar / leave): ${JSON.stringify(r.calendarRows)}`);
  log(`  rows without punches: day type matched ${r.calendarMatched}/${Object.values(r.calendarRows).reduce((a, b) => a + b, 0)}`);
  log(`  status matched ${r.statusMatched}/${r.withPunches}; net minutes matched ${r.netMatched}/${r.withPunches}; overtime matched ${r.overtimeMatched}/${r.withPunches}; rows fully matched ${r.fullyMatched}/${r.withPunches}`);
  if (r.mismatches.length) {
    log(`  disagreements by field: ${JSON.stringify(r.byField)} (product defects per 00_README step 3; no data was altered to hide them)`);
    for (const m of r.mismatches.slice(0, detail)) log(`    ${m.record} ${m.employee} ${m.date} ${m.field}: expected ${m.expected}, engine ${m.actual}${m.note ? ` (${m.note})` : ""}`);
    if (r.mismatches.length > detail) log(`    ... ${r.mismatches.length - detail} more`);
  }
}
