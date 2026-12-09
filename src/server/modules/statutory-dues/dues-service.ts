import "server-only";

import { enforce, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import {
  buildDues,
  challanExternalKey,
  DUE_HEAD_CODES,
  dueStatus,
  headDefinition,
  matchCalendar,
  PERIOD_PATTERN,
  summariseDues,
  validateChallan,
  type CalendarEntry,
  type ChallanRecord,
  type DueHead,
  type DueRow,
  type DueTotals,
  type LineAggregate,
  type RecordChallanInput,
} from "./dues-rules";
import {
  legalEntityExists,
  selectCalendar,
  selectChallanByKey,
  selectChallans,
  selectLineAggregates,
  selectMinorUnits,
  selectPeriods,
  upsertChallan,
  type CalendarRow,
  type ChallanRow,
  type LineRow,
} from "./dues-repository";

/**
 * Tax & statutory dues — service layer.
 *
 * RBAC: reading needs `compliance.filing.read` (tenant-wide figures, so no self/team narrowing applies); recording a
 * challan needs `compliance.filing.approve`. A challan records a payment a person already made at the bank or the
 * authority's portal; nothing here transmits a payment or a return.
 */

const READ_PERMISSION = "compliance.filing.read";
const WRITE_PERMISSION = "compliance.filing.approve";

const today = (): string => new Date().toISOString().slice(0, 10);

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function iso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function isHead(value: unknown): value is DueHead {
  return typeof value === "string" && (DUE_HEAD_CODES as readonly string[]).includes(value);
}

export function toLineAggregate(row: LineRow): LineAggregate {
  return {
    code: row.code,
    legalEntityId: row.legal_entity_id,
    legalEntityName: row.legal_entity_name,
    stateCode: row.state_code,
    currency: row.currency,
    amountMinor: String(row.amount_minor ?? "0"),
    employees: Number(row.employees ?? 0),
    runs: Array.isArray(row.runs) ? row.runs : [],
  };
}

export function toCalendarEntry(row: CalendarRow): CalendarEntry {
  const attributes = row.attributes ?? {};
  const dueDate = text(attributes.due_date);
  return {
    id: row.id,
    legalEntityId: row.legal_entity_id,
    head: isHead(attributes.head) ? attributes.head : null,
    formCode: text(attributes.form_code),
    stateCode: text(attributes.state_code),
    period: text(attributes.period),
    dueDate: dueDate && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null,
    title: text(attributes.title),
  };
}

export function toChallan(row: ChallanRow): ChallanRecord | null {
  const data = row.data ?? {};
  const reference = text(data.challanReference);
  const paidOn = text(data.paidOn);
  const amount = text(data.amountPaidMinor);
  const currency = text(data.currency);
  if (!reference || !paidOn || !amount || !/^\d+$/.test(amount) || !currency) return null;
  return {
    id: row.id,
    key: row.external_key,
    challanReference: reference,
    paidOn,
    amountPaidMinor: amount,
    currency,
    bankReference: text(data.bankReference),
    lateReason: text(data.lateReason),
    recordedAt: iso(row.updated_at) ?? iso(row.created_at),
  };
}

export type StatutoryDuesView = {
  asOf: string;
  period: string | null;
  periods: string[];
  rows: DueRow[];
  totals: DueTotals;
  minorUnits: Record<string, number>;
  canRecord: boolean;
  /** Heads with no payroll line in the period: not deducted by the run, so nothing is shown as owed. */
  notDeducted: DueHead[];
  /** Whether any line carried an employer contribution; when false the employer share is reported as not computed. */
  employerComputed: boolean;
};

export async function loadStatutoryDues(access: Access, requested: string | null): Promise<StatutoryDuesView> {
  enforce(access.context, READ_PERMISSION, { tenantId: access.tenantId });
  if (requested !== null && !PERIOD_PATTERN.test(requested)) {
    throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Use the YYYY-MM period format.", details: [{ field: "period", issue: "invalid_period" }] });
  }
  const asOf = today();
  const periods = await selectPeriods(access);
  const period = requested ?? periods[0] ?? null;
  const canRecord = access.context.permissions.includes(WRITE_PERMISSION);
  if (period === null) {
    return { asOf, period, periods, rows: [], totals: [], minorUnits: {}, canRecord, notDeducted: [...DUE_HEAD_CODES], employerComputed: false };
  }
  const [lineRows, calendarRows, challanRows] = await Promise.all([selectLineAggregates(access, period), selectCalendar(access, period), selectChallans(access, period)]);
  const challans = new Map<string, ChallanRecord>();
  for (const row of challanRows) {
    const challan = toChallan(row);
    if (challan && !challans.has(challan.key)) challans.set(challan.key, challan);
  }
  const rows = buildDues({ period, lines: lineRows.map(toLineAggregate), calendar: calendarRows.map(toCalendarEntry), challans, today: asOf });
  const present = new Set(rows.map((row) => row.head));
  const minorUnits = await selectMinorUnits(access, [...new Set(rows.map((row) => row.currency))]);
  return {
    asOf,
    period,
    periods,
    rows,
    totals: summariseDues(rows),
    minorUnits,
    canRecord,
    notDeducted: DUE_HEAD_CODES.filter((head) => !present.has(head)),
    employerComputed: rows.some((row) => row.employerMinor !== null),
  };
}

export async function recordChallan(access: Access, input: RecordChallanInput, requestId: string): Promise<{ id: string; key: string; status: DueRow["status"] }> {
  enforce(access.context, WRITE_PERMISSION, { tenantId: access.tenantId });
  const definition = headDefinition(input.head);
  const stateCode = definition.level === "state" ? (input.stateCode ? input.stateCode.toUpperCase() : null) : null;
  if (definition.level === "state" && stateCode === null) {
    throw new HttpError({ status: 422, code: "VALIDATION_FAILED", message: "Choose the state this remittance is for.", details: [{ field: "stateCode", issue: "required" }] });
  }
  if (!(await legalEntityExists(access, input.legalEntityId))) {
    throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  }
  // The due must exist in the period: a challan is evidence against a computed liability, never a free-standing amount.
  const [lineRows, calendarRows] = await Promise.all([selectLineAggregates(access, input.period), selectCalendar(access, input.period)]);
  const asOf = today();
  const dues = buildDues({ period: input.period, lines: lineRows.map(toLineAggregate), calendar: calendarRows.map(toCalendarEntry), challans: new Map(), today: asOf });
  const due = dues.find((row) => row.head === input.head && row.legalEntityId === input.legalEntityId && row.stateCode === stateCode && row.currency === input.currency);
  if (!due) {
    throw new HttpError({ status: 422, code: "STATUTORY_DUE_NOT_FOUND", message: "No payroll liability exists for this head, entity and period.", details: [{ field: "head", issue: "no_liability" }] });
  }
  const entry = matchCalendar(calendarRows.map(toCalendarEntry), { head: input.head, level: definition.level, legalEntityId: input.legalEntityId, stateCode, period: input.period });
  const issues = validateChallan({ paidOn: input.paidOn, dueDate: entry?.dueDate ?? null, lateReason: input.lateReason, today: asOf });
  if (issues.length > 0) {
    throw new HttpError({
      status: 422,
      code: issues.some((issue) => issue.field === "lateReason") ? "LATE_PAYMENT_REASON_REQUIRED" : "VALIDATION_FAILED",
      message: "Check the challan fields.",
      details: issues,
    });
  }
  const key = challanExternalKey({ period: input.period, head: input.head, legalEntityId: input.legalEntityId, stateCode });
  const prior = await selectChallanByKey(access, key);
  const data = {
    period: input.period,
    head: input.head,
    legalEntityId: input.legalEntityId,
    stateCode,
    challanReference: input.challanReference,
    paidOn: input.paidOn,
    amountPaidMinor: input.amountPaidMinor,
    currency: input.currency,
    bankReference: input.bankReference ?? null,
    lateReason: input.lateReason ?? null,
    note: input.note ?? null,
    dueDate: entry?.dueDate ?? null,
    calendarItemId: entry?.id ?? null,
    liabilityMinorAtCapture: due.totalMinor,
    provisionalAtCapture: due.provisional,
  };
  const id = await upsertChallan(access, {
    key,
    paidOn: input.paidOn,
    data,
    before: prior ? prior.data : null,
    reason: prior ? "Statutory challan corrected" : "Statutory challan recorded",
    requestId,
  });
  if (!id) throw new HttpError({ status: 409, code: "WORKFLOW_CONFLICT", message: "The challan could not be stored. Refresh and retry." });
  const { status } = dueStatus({ dueDate: entry?.dueDate ?? null, paidOn: input.paidOn, today: asOf });
  return { id, key, status };
}
