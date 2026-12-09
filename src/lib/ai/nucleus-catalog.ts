import { permitted, workflowOperations, type WorkflowOperation } from '@/lib/workflow-catalog';
/**
 * Nucleus AI action catalog.
 * Lists every HRMS action the AI may draft, mapped to real /api/v1/ routes.
 * Ported from helper/src/lib/ai/nucleus-catalog.ts — no workflow-catalog dependency
 * (we use a self-contained flat structure compatible with our existing codebase).
 */

export type NucleusAction = {
  /** Function name exposed to the model. Snake case, verb first. */
  name: string;
  /** HTTP method + path of the real /api/v1/ route this drives. */
  method: 'POST' | 'PUT' | 'PATCH';
  path: string;
  /** One-line description the model reads to select the right tool. */
  summary: string;
  /** Navigation id of the screen that owns this action; opened when the draft is shown. */
  screen: string;
  /** Fields the model must collect before a draft can be shown. Names match the API contract. */
  requiredFields: Array<{
    name: string;
    label: string;
    kind: 'text' | 'date' | 'select' | 'number' | 'boolean';
    optional?: boolean;
    options?: string[];
    format?: 'date' | 'uuid' | 'email' | 'time';
    hint?: string;
  }>;
  /** Builds the exact request body from the collected values (derived fields such as day counts). */
  toBody?: (values: Record<string, unknown>) => Record<string, unknown>;
};

const inclusiveDays = (from: unknown, to: unknown): number => {
  const start = Date.parse(`${String(from)}T00:00:00Z`);
  const end = Date.parse(`${String(to)}T00:00:00Z`);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? Math.round((end - start) / 86_400_000) + 1 : 0;
};
const IST = (day: unknown, time: unknown) => `${String(day)}T${String(time)}:00+05:30`;

const EMPLOYEE_FIELD = { name: 'employeeId', label: 'Employee', kind: 'text' as const, format: 'uuid' as const, hint: 'The id returned by find_employee; use the caller\'s own id for "me".' };

export const NUCLEUS_ACTIONS: readonly NucleusAction[] = [
  {
    name: 'apply_leave',
    method: 'POST',
    path: '/api/v1/leave-requests',
    summary: 'Raise a leave request for an employee over an inclusive date range.',
    screen: 'leave_requests',
    requiredFields: [
      EMPLOYEE_FIELD,
      { name: 'leaveType', label: 'Leave type', kind: 'select', options: ['EL', 'CL', 'SL', 'COFF', 'BIRTHDAY'], hint: 'EL earned, CL casual, SL sick, COFF compensatory off, BIRTHDAY birthday leave' },
      { name: 'startsOn', label: 'From', kind: 'date', format: 'date', hint: 'YYYY-MM-DD' },
      { name: 'endsOn', label: 'To', kind: 'date', format: 'date', hint: 'YYYY-MM-DD, same as From for one day' },
      { name: 'reason', label: 'Reason', kind: 'text', optional: true },
    ],
    toBody: (v) => ({ employeeId: v.employeeId, leaveType: v.leaveType, startsOn: v.startsOn, endsOn: v.endsOn, days: inclusiveDays(v.startsOn, v.endsOn), ...(v.reason ? { reason: v.reason } : {}) }),
  },
  {
    name: 'record_attendance_punches',
    method: 'POST',
    path: '/api/v1/attendance/punches',
    summary: 'Record the in and out punches of an employee for one work date.',
    screen: 'attendance_detail',
    requiredFields: [
      EMPLOYEE_FIELD,
      { name: 'workDate', label: 'Work date', kind: 'date', format: 'date' },
      { name: 'punchIn', label: 'In', kind: 'text', format: 'time', hint: 'HH:MM, 24-hour' },
      { name: 'punchOut', label: 'Out', kind: 'text', format: 'time', hint: 'HH:MM, 24-hour' },
    ],
    toBody: (v) => ({ employeeId: v.employeeId, workDate: v.workDate, punches: [{ type: 'in', at: IST(v.workDate, v.punchIn), source: 'web' }, { type: 'out', at: IST(v.workDate, v.punchOut), source: 'web' }] }),
  },
  {
    name: 'request_attendance_correction',
    method: 'POST',
    path: '/api/v1/regularizations',
    summary: 'Raise a regularization (correction) for an attendance day that was recorded wrongly.',
    screen: 'attendance_exceptions',
    requiredFields: [
      EMPLOYEE_FIELD,
      { name: 'date', label: 'Attendance date', kind: 'date', format: 'date' },
      { name: 'kind', label: 'Correction type', kind: 'select', options: ['missing-punch', 'official-duty', 'late-arrival', 'system-failure', 'shift-correct', 'break-correct'] },
      { name: 'reason', label: 'Reason', kind: 'text', hint: 'At least 5 characters' },
      { name: 'claimedIn', label: 'Claimed in', kind: 'text', format: 'time', optional: true, hint: 'HH:MM, 24-hour' },
      { name: 'claimedOut', label: 'Claimed out', kind: 'text', format: 'time', optional: true, hint: 'HH:MM, 24-hour' },
    ],
  },
  {
    // Travel & duty register (operational resource `travel`). Creates the request in its initial `draft` state for
    // the normal submit → approval flow; it does not apply for a visa or book anything.
    name: 'raise_travel_request',
    method: 'POST',
    path: '/api/v1/operations/travel',
    summary: 'Prepare a travel, deputation or onsite-assignment request for one employee (one draft per person). It records the trip in the Travel & duty register for approval; it does not apply for a visa, book tickets or contact any embassy.',
    screen: 'ops_travel',
    requiredFields: [
      EMPLOYEE_FIELD,
      { name: 'requestType', label: 'Request type', kind: 'select', options: ['business_travel', 'local_duty', 'field_visit'], hint: 'business_travel for travel abroad, deputation or an onsite project' },
      { name: 'purpose', label: 'Purpose', kind: 'text', hint: 'For example: short-term client project; visa to be arranged' },
      { name: 'origin', label: 'From', kind: 'text', hint: 'City and country the person travels from' },
      { name: 'destination', label: 'Destination', kind: 'text', hint: 'City and country, for example New York, US' },
      { name: 'startDate', label: 'Start date', kind: 'date', format: 'date', hint: 'YYYY-MM-DD' },
      { name: 'endDate', label: 'End date', kind: 'date', format: 'date', hint: 'YYYY-MM-DD' },
      { name: 'transport', label: 'Transport', kind: 'select', options: ['rail', 'air', 'road', 'company_vehicle'] },
      { name: 'estimatedCostMinor', label: 'Estimated cost', kind: 'number', hint: 'Whole amount in the smallest currency unit (paise); ask the person, never estimate' },
      { name: 'advanceMinor', label: 'Advance', kind: 'number', hint: 'Advance requested in the smallest currency unit; 0 when none' },
      { name: 'contactPhone', label: 'Contact phone', kind: 'text' },
      { name: 'accommodation', label: 'Accommodation', kind: 'text', optional: true },
    ],
    toBody: (v) => ({
      employeeId: v.employeeId, requestType: v.requestType, purpose: v.purpose, origin: v.origin, destination: v.destination,
      startDate: v.startDate, endDate: v.endDate, transport: v.transport,
      estimatedCostMinor: Number(v.estimatedCostMinor), advanceMinor: Number(v.advanceMinor), contactPhone: v.contactPhone,
      ...(v.accommodation ? { accommodation: v.accommodation } : {}),
    }),
  },
];

export type DraftField = {
  name: string;
  label: string;
  value: unknown;
  optional: boolean;
  origin: 'supplied' | 'default';
};

export type ActionDraft = {
  action: NucleusAction;
  fields: DraftField[];
  body: Record<string, unknown>;
};

export type TraceEntry = {
  tool: string;
  outcome: 'ok' | 'needs_more_info' | 'draft' | 'error';
  detail?: string;
  at: number;
};

export function findAction(name: string): NucleusAction | undefined {
  return NUCLEUS_ACTIONS.find((a) => a.name === name);
}

export function validateDraft(
  action: NucleusAction,
  values: Record<string, unknown>,
): { missing: Array<{ field: string; label: string }>; fields: DraftField[]; body: Record<string, unknown> } {
  const missing: Array<{ field: string; label: string }> = [];
  const fields: DraftField[] = [];
  const body: Record<string, unknown> = {};

  for (const field of action.requiredFields) {
    const raw = values[field.name];
    const supplied = raw !== undefined && raw !== null && raw !== '';
    if (!supplied) {
      if (!field.optional) missing.push({ field: field.name, label: field.label });
      continue;
    }
    const text = String(raw).trim();
    const bad =
      (field.format === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(text)) ||
      (field.format === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) ||
      (field.format === 'uuid' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(text)) ||
      (field.kind === 'number' && !/^\d+$/.test(text)) ||
      (field.options !== undefined && !field.options.includes(text));
    if (bad) {
      missing.push({ field: field.name, label: `${field.label} (${field.options ? `one of ${field.options.join(', ')}` : field.hint ?? field.format})` });
      continue;
    }
    body[field.name] = text;
    fields.push({ name: field.name, label: field.label, value: text, optional: Boolean(field.optional), origin: 'supplied' });
  }

  return { missing, fields, body: missing.length === 0 && action.toBody ? action.toBody(body) : body };
}

/** Server endpoint that runs a confirmed draft under the caller's own session (execute_hrms_action). */
export const NUCLEUS_ACTION_EXECUTE_PATH = '/api/v1/ai/nucleus/actions';

/** The confirmed draft's values, as collected (the server re-validates them and derives the request body itself). */
export function draftValues(draft: ActionDraft): Record<string, string> {
  return Object.fromEntries(draft.fields.map((field) => [field.name, String(field.value)]));
}

/**
 * Runs only from the confirmation card. The server re-checks the caller's permission for the action, then calls the
 * owning /api/v1 handler with the caller's session; its response is returned unchanged.
 */
export async function submitDraft(draft: ActionDraft): Promise<{ ok: boolean; message: string }> {
  const response = await fetch(NUCLEUS_ACTION_EXECUTE_PATH, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({ action: draft.action.name, values: draftValues(draft) }),
  });
  const payload = await response.json().catch(() => null) as { error?: { message?: string }; data?: { id?: string } } | null;
  if (!response.ok) {
    return { ok: false, message: payload?.error?.message ?? `The request was refused (${response.status}).` };
  }
  return { ok: true, message: payload?.data?.id ? `Recorded as ${payload.data.id}.` : 'Recorded.' };
}

/* -------------------------------------------------------------------------- */
/* Permission filtering: the model is only told about actions the caller may run. */
/* -------------------------------------------------------------------------- */

const operationIndex = new Map<string, WorkflowOperation>(
  workflowOperations.map((operation) => [`${operation.method} ${operation.path}`, operation]),
);

export type ResolvedAction = NucleusAction & { operation: WorkflowOperation };

/** Actions whose backing API operation exists and whose permissions the caller holds. Unknown operations are excluded. */
export function nucleusActionsFor(permissions: readonly string[]): ResolvedAction[] {
  const held = [...permissions];
  return NUCLEUS_ACTIONS.flatMap((action) => {
    const operation = operationIndex.get(`${action.method} ${action.path}`);
    return operation && permitted(operation, held) ? [{ ...action, operation }] : [];
  });
}
