/**
 * Tax & statutory dues — pure rules, free of `server-only` so they are unit tested directly.
 *
 * A due is one statutory head (TDS, PF, ESI, PT, LWF) for one payroll period, one legal entity and — for the
 * state-levied heads — one state. Its amount is the sum of the payroll lines the payroll engine already wrote for
 * that period; this module never applies a rate, a slab or a ceiling of its own, so nothing here can disagree with
 * the rule pack the run was calculated against. A head whose lines do not exist is reported as not deducted, never
 * as zero owed.
 *
 * The due date comes from the tenant's obligation calendar (`compliance_calendar_items`, per legal entity). Without a
 * calendar entry the due is "unscheduled": it still shows, with no invented date. Payment is evidenced by a challan
 * record (`vp_feature_records`, kind `statutory_challan`) keyed per due, so a repeat capture corrects rather than
 * duplicates.
 *
 * Money is integer minor units held as `bigint` and serialised as a decimal string; it is never a float.
 */
import { z } from "zod";

export const CHALLAN_KIND = "statutory_challan";

export const DUE_HEAD_CODES = ["tds", "pf", "esi", "pt", "lwf"] as const;
export type DueHead = (typeof DUE_HEAD_CODES)[number];

export type DueLevel = "central" | "state";

export type DueHeadDefinition = {
  head: DueHead;
  /** Central heads are remitted per legal entity; state heads per legal entity and state. */
  level: DueLevel;
  /** Payroll line codes (`payroll_lines.attributes.code`) withheld from employees. */
  employeeCodes: readonly string[];
  /** Payroll line codes for the employer's own contribution, when the engine writes them. */
  employerCodes: readonly string[];
  /** Obligation-calendar form code prefixes that schedule this head (used when an item carries no `head`). */
  calendarPrefixes: readonly string[];
};

/** Structural catalogue of heads: line codes and grouping only — no rate, slab, ceiling or due day lives here. */
export const DUE_HEADS: readonly DueHeadDefinition[] = [
  { head: "tds", level: "central", employeeCodes: ["tds"], employerCodes: [], calendarPrefixes: ["TDS"] },
  { head: "pf", level: "central", employeeCodes: ["pf"], employerCodes: ["pf_employer"], calendarPrefixes: ["PF", "ECR"] },
  { head: "esi", level: "central", employeeCodes: ["esi"], employerCodes: ["esi_employer"], calendarPrefixes: ["ESI"] },
  { head: "pt", level: "state", employeeCodes: ["pt"], employerCodes: [], calendarPrefixes: ["PT"] },
  { head: "lwf", level: "state", employeeCodes: ["lwf"], employerCodes: ["lwf_employer"], calendarPrefixes: ["LWF"] },
];

export const ALL_LINE_CODES: readonly string[] = DUE_HEADS.flatMap((definition) => [...definition.employeeCodes, ...definition.employerCodes]);

export function headDefinition(head: DueHead): DueHeadDefinition {
  const found = DUE_HEADS.find((definition) => definition.head === head);
  if (!found) throw new Error(`Unknown statutory head ${head}`);
  return found;
}

/** The head and the side (employee/employer) a payroll line code belongs to. */
export function classifyLineCode(code: string): { head: DueHead; side: "employee" | "employer" } | null {
  for (const definition of DUE_HEADS) {
    if (definition.employeeCodes.includes(code)) return { head: definition.head, side: "employee" };
    if (definition.employerCodes.includes(code)) return { head: definition.head, side: "employer" };
  }
  return null;
}

export const DUE_STATUSES = ["pending", "filed", "late"] as const;
export type DueStatus = (typeof DUE_STATUSES)[number];

/** Runs whose lines are final; any other run makes the due provisional. */
export const FINAL_RUN_STATUSES: readonly string[] = ["finalized", "posted", "paid"];

/** Runs that carry calculated lines at all. */
export const COUNTED_RUN_STATUSES: readonly string[] = ["calculated", "approved", ...FINAL_RUN_STATUSES];

export const PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export const CHALLAN_LIMITS = { referenceMax: 60, bankReferenceMax: 60, noteMax: 500, lateReasonMin: 20 } as const;

// ---------------------------------------------------------------------------
// Request contract
// ---------------------------------------------------------------------------

export const recordChallanSchema = z
  .object({
    period: z.string().regex(PERIOD_PATTERN, "Use the YYYY-MM period format."),
    head: z.enum(DUE_HEAD_CODES),
    legalEntityId: z.guid(),
    stateCode: z.string().trim().min(1).max(10).nullable(),
    challanReference: z.string().trim().min(3).max(CHALLAN_LIMITS.referenceMax),
    paidOn: z.string().regex(ISO_DATE, "Use the YYYY-MM-DD date format."),
    amountPaidMinor: z.string().regex(/^\d{1,18}$/, "Enter the amount paid in minor units."),
    currency: z.string().regex(/^[A-Z]{3}$/),
    bankReference: z.string().trim().max(CHALLAN_LIMITS.bankReferenceMax).optional(),
    lateReason: z.string().trim().max(CHALLAN_LIMITS.noteMax).optional(),
    note: z.string().trim().max(CHALLAN_LIMITS.noteMax).optional(),
  })
  .strict();

export type RecordChallanInput = z.infer<typeof recordChallanSchema>;

export function challanExternalKey(input: { period: string; head: DueHead; legalEntityId: string; stateCode: string | null }): string {
  return `CHALLAN:${input.period}:${input.head}:${input.legalEntityId}:${input.stateCode ?? "-"}`;
}

// ---------------------------------------------------------------------------
// Aggregation
// ---------------------------------------------------------------------------

export type LineAggregate = {
  code: string;
  legalEntityId: string | null;
  legalEntityName: string | null;
  stateCode: string | null;
  currency: string;
  amountMinor: string;
  /** Distinct employees with this line in the period. */
  employees: number;
  runs: ReadonlyArray<{ id: string; status: string; scope: string }>;
};

export type CalendarEntry = {
  id: string;
  legalEntityId: string;
  head: DueHead | null;
  formCode: string | null;
  stateCode: string | null;
  period: string | null;
  dueDate: string | null;
  title: string | null;
};

export type ChallanRecord = {
  id: string;
  key: string;
  challanReference: string;
  paidOn: string;
  amountPaidMinor: string;
  currency: string;
  bankReference: string | null;
  lateReason: string | null;
  recordedAt: string | null;
};

export type DueRow = {
  key: string;
  head: DueHead;
  level: DueLevel;
  legalEntityId: string | null;
  legalEntityName: string | null;
  stateCode: string | null;
  currency: string;
  employeeMinor: string;
  employerMinor: string | null;
  totalMinor: string;
  employees: number;
  runs: Array<{ id: string; status: string; scope: string }>;
  provisional: boolean;
  dueDate: string | null;
  calendarItemId: string | null;
  calendarTitle: string | null;
  challan: ChallanRecord | null;
  status: DueStatus;
  overdueDays: number | null;
  paidLateDays: number | null;
  varianceMinor: string | null;
};

function epochDay(value: string | null): number | null {
  if (!value || !ISO_DATE.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  return Number.isNaN(time) ? null : Math.floor(time / 86_400_000);
}

/** The month after `period`, as YYYY-MM (monthly remittances fall due in the following month). */
export function followingMonth(period: string): string {
  const [year, month] = period.split("-").map(Number) as [number, number];
  return month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, "0")}`;
}

function calendarHead(entry: CalendarEntry): DueHead | null {
  if (entry.head) return entry.head;
  const code = (entry.formCode ?? "").toUpperCase();
  const match = DUE_HEADS.find((definition) => definition.calendarPrefixes.some((prefix) => code === prefix || code.startsWith(`${prefix}-`) || code.startsWith(`${prefix}_`)));
  return match?.head ?? null;
}

function calendarState(entry: CalendarEntry): string | null {
  if (entry.stateCode) return entry.stateCode.toUpperCase();
  const code = (entry.formCode ?? "").toUpperCase();
  const separator = code.search(/[-_]/);
  return separator > 0 ? code.slice(separator + 1) || null : null;
}

/**
 * The calendar entry that schedules a due: same entity and head, same state for a state head, and either tagged with
 * the period or falling due in the month after it. An entry tagged with the period always wins.
 */
export function matchCalendar(entries: readonly CalendarEntry[], due: { head: DueHead; level: DueLevel; legalEntityId: string | null; stateCode: string | null; period: string }): CalendarEntry | null {
  if (!due.legalEntityId) return null;
  const following = followingMonth(due.period);
  const candidates = entries.filter((entry) => {
    if (entry.legalEntityId !== due.legalEntityId || calendarHead(entry) !== due.head) return false;
    if (due.level === "state" && calendarState(entry) !== (due.stateCode ?? "").toUpperCase()) return false;
    if (entry.period) return entry.period === due.period;
    return entry.dueDate !== null && entry.dueDate.slice(0, 7) === following;
  });
  return candidates.find((entry) => entry.period === due.period) ?? candidates[0] ?? null;
}

export function dueStatus(input: { dueDate: string | null; paidOn: string | null; today: string }): { status: DueStatus; overdueDays: number | null; paidLateDays: number | null } {
  const due = epochDay(input.dueDate);
  const paid = epochDay(input.paidOn);
  const today = epochDay(input.today);
  if (paid !== null) {
    const late = due !== null && paid > due ? paid - due : null;
    return { status: late === null ? "filed" : "late", overdueDays: null, paidLateDays: late };
  }
  if (due !== null && today !== null && today > due) return { status: "late", overdueDays: today - due, paidLateDays: null };
  return { status: "pending", overdueDays: null, paidLateDays: null };
}

export function dueKey(head: DueHead, legalEntityId: string | null, stateCode: string | null, currency: string): string {
  return `${head}:${legalEntityId ?? "-"}:${stateCode ?? "-"}:${currency}`;
}

/**
 * Folds payroll line aggregates into dues: one row per head, entity, state (state heads only) and currency. Sums are
 * exact `bigint` additions. A run that is not final marks the due provisional.
 */
export function buildDues(args: {
  period: string;
  lines: readonly LineAggregate[];
  calendar: readonly CalendarEntry[];
  challans: ReadonlyMap<string, ChallanRecord>;
  today: string;
}): DueRow[] {
  type Acc = { head: DueHead; level: DueLevel; legalEntityId: string | null; legalEntityName: string | null; stateCode: string | null; currency: string; employee: bigint; employer: bigint | null; employees: number; runs: Map<string, { id: string; status: string; scope: string }> };
  const groups = new Map<string, Acc>();
  for (const line of args.lines) {
    const classified = classifyLineCode(line.code);
    if (!classified) continue;
    const definition = headDefinition(classified.head);
    const stateCode = definition.level === "state" ? line.stateCode : null;
    const key = dueKey(classified.head, line.legalEntityId, stateCode, line.currency);
    let acc = groups.get(key);
    if (!acc) {
      acc = { head: classified.head, level: definition.level, legalEntityId: line.legalEntityId, legalEntityName: line.legalEntityName, stateCode, currency: line.currency, employee: BigInt(0), employer: null, employees: 0, runs: new Map() };
      groups.set(key, acc);
    }
    const amount = BigInt(line.amountMinor);
    if (classified.side === "employee") {
      acc.employee += amount;
      acc.employees += line.employees;
    } else {
      acc.employer = (acc.employer ?? BigInt(0)) + amount;
    }
    for (const run of line.runs) acc.runs.set(run.id, run);
  }

  const order = (head: DueHead) => DUE_HEAD_CODES.indexOf(head);
  return [...groups.values()]
    .map((acc): DueRow => {
      const total = acc.employee + (acc.employer ?? BigInt(0));
      const entry = matchCalendar(args.calendar, { head: acc.head, level: acc.level, legalEntityId: acc.legalEntityId, stateCode: acc.stateCode, period: args.period });
      const key = acc.legalEntityId ? challanExternalKey({ period: args.period, head: acc.head, legalEntityId: acc.legalEntityId, stateCode: acc.stateCode }) : "";
      const challan = key ? args.challans.get(key) ?? null : null;
      const dueDate = entry?.dueDate ?? null;
      const status = dueStatus({ dueDate, paidOn: challan?.paidOn ?? null, today: args.today });
      const runs = [...acc.runs.values()];
      return {
        key: dueKey(acc.head, acc.legalEntityId, acc.stateCode, acc.currency),
        head: acc.head,
        level: acc.level,
        legalEntityId: acc.legalEntityId,
        legalEntityName: acc.legalEntityName,
        stateCode: acc.stateCode,
        currency: acc.currency,
        employeeMinor: acc.employee.toString(),
        employerMinor: acc.employer === null ? null : acc.employer.toString(),
        totalMinor: total.toString(),
        employees: acc.employees,
        runs,
        provisional: runs.some((run) => !FINAL_RUN_STATUSES.includes(run.status)),
        dueDate,
        calendarItemId: entry?.id ?? null,
        calendarTitle: entry?.title ?? null,
        challan,
        status: status.status,
        overdueDays: status.overdueDays,
        paidLateDays: status.paidLateDays,
        varianceMinor: challan && challan.currency === acc.currency ? (BigInt(challan.amountPaidMinor) - total).toString() : null,
      };
    })
    .sort((left, right) => order(left.head) - order(right.head) || (left.legalEntityName ?? "").localeCompare(right.legalEntityName ?? "") || (left.stateCode ?? "").localeCompare(right.stateCode ?? ""));
}

export type DueTotals = Array<{ head: DueHead; currency: string; totalMinor: string; paidMinor: string; outstandingMinor: string; count: number; late: number }>;

/** Per-head, per-currency totals. Amounts in different currencies are never added together. */
export function summariseDues(rows: readonly DueRow[]): DueTotals {
  const map = new Map<string, { head: DueHead; currency: string; total: bigint; paid: bigint; count: number; late: number }>();
  for (const row of rows) {
    const key = `${row.head}:${row.currency}`;
    const acc = map.get(key) ?? { head: row.head, currency: row.currency, total: BigInt(0), paid: BigInt(0), count: 0, late: 0 };
    acc.total += BigInt(row.totalMinor);
    if (row.challan && row.challan.currency === row.currency) acc.paid += BigInt(row.challan.amountPaidMinor);
    acc.count += 1;
    if (row.status === "late") acc.late += 1;
    map.set(key, acc);
  }
  return [...map.values()].map((acc) => {
    const outstanding = acc.total - acc.paid;
    return { head: acc.head, currency: acc.currency, totalMinor: acc.total.toString(), paidMinor: acc.paid.toString(), outstandingMinor: (outstanding < BigInt(0) ? BigInt(0) : outstanding).toString(), count: acc.count, late: acc.late };
  });
}

/** A challan paid after the due date must say why, as a filing outcome must (statutory register rule). */
export function validateChallan(input: { paidOn: string; dueDate: string | null; lateReason: string | null | undefined; today: string }): Array<{ field: string; issue: string }> {
  const issues: Array<{ field: string; issue: string }> = [];
  const paid = epochDay(input.paidOn);
  const today = epochDay(input.today);
  if (paid === null) issues.push({ field: "paidOn", issue: "invalid_date" });
  else if (today !== null && paid > today) issues.push({ field: "paidOn", issue: "future_date" });
  const due = epochDay(input.dueDate);
  if (paid !== null && due !== null && paid > due && (input.lateReason ?? "").trim().length < CHALLAN_LIMITS.lateReasonMin) {
    issues.push({ field: "lateReason", issue: "late_reason_required" });
  }
  return issues;
}
