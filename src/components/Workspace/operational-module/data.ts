import { missingText } from "@/lib/display/missing";
import type { FormField } from "@/lib/form-validation";
import { userErrorMessage } from "@/lib/errors/user-message";

/**
 * Types and API helpers for OperationalModuleView. Records come from
 * GET/POST /api/v1/ops/modules/{moduleId}/records and PATCH .../records/{id}[/state];
 * lookups from /api/v1/dossier-lookups/{employees|locations|departments} and the shift_master register;
 * the audit trail from GET /api/v1/ops/audit-events?entityId=.
 */

export const NS = "components.Workspace.OperationalModuleView";
/** A record dialog with more fields than this opens as a wide sheet. */
export const WIDE_FIELD_COUNT = 8;
/** Below this width a wide sheet becomes full screen. */
export const COMPACT_QUERY = "(max-width: 800px)";

export type Translate = (key: string, fallback: string, params?: Record<string, string | number>) => string;

export type ModuleField = FormField & { options?: Array<string | { value: string; label?: string }>; derive?: FormField["derive"] };

export type OperationalModule = {
  id: string;
  screenId: string;
  title: string;
  description?: string;
  primary: string;
  fields: ModuleField[];
  states: string[];
  actions: string[];
  columns: string[];
  endpoint?: string | null;
};

export type ModuleRecord = {
  id: string;
  status: string | null;
  employeeId: string | null;
  attributes: Record<string, unknown>;
  createdAt: string | null;
  updatedAt: string | null;
};

export type Option = { value: string; label: string };
export type LookupKind = "employees" | "locations" | "departments" | "shifts";
export type LookupState = { status: "idle" | "loading" } | { status: "ready"; options: Option[] } | { status: "error"; message: string };
export type ResolvedField = ModuleField & { lookup: LookupKind | null; choices: Option[] };

export type AuditEvent = { id: string; action: string; reason: string | null; created_at: string; actor_user_id: string | null };

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors: Record<string, string>;
  constructor(message: string, status: number, code: string, fieldErrors: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

type ErrorBody = { error?: { message?: string; code?: string; details?: Array<{ field?: string; issue?: string }> } };

export async function requestJson<T>(url: string, init: RequestInit, fallbackMessage: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", ...init });
  } catch {
    throw new ApiError(userErrorMessage(new TypeError(fallbackMessage)), 0, "NETWORK_ERROR", {});
  }
  const body = (await response.json().catch(() => null)) as (T & ErrorBody) | null;
  if (!response.ok || body === null) {
    const fieldErrors: Record<string, string> = {};
    for (const detail of body?.error?.details ?? []) {
      if (detail.field && detail.issue && !fieldErrors[detail.field]) fieldErrors[detail.field] = detail.issue;
    }
    throw new ApiError(userErrorMessage({ status: response.status }), response.status, body?.error?.code || "REQUEST_FAILED", fieldErrors);
  }
  return body;
}

export function recordsUrl(module: OperationalModule): string {
  return module.endpoint || `/api/v1/ops/modules/${encodeURIComponent(module.id)}/records`;
}

type Envelope<T> = { data: T; meta?: { total?: number } };

export function toRecord(raw: Partial<ModuleRecord> & { id: string }): ModuleRecord {
  return {
    id: raw.id,
    status: raw.status ?? null,
    employeeId: raw.employeeId ?? null,
    attributes: raw.attributes ?? {},
    createdAt: raw.createdAt ?? null,
    updatedAt: raw.updatedAt ?? null,
  };
}

export async function fetchRecords(url: string, args: { page: number; pageSize: number; search: string }, signal: AbortSignal, fallback: string) {
  const query = new URLSearchParams({ page: String(args.page), pageSize: String(args.pageSize) });
  if (args.search.trim()) query.set("search", args.search.trim());
  const body = await requestJson<Envelope<Array<ModuleRecord & { id: string }>>>(`${url}?${query}`, { signal }, fallback);
  const meta = body.meta as { total?: number; writable?: boolean } | undefined;
  return { items: (Array.isArray(body.data) ? body.data : []).map(toRecord), total: meta?.total ?? 0, writable: meta?.writable !== false };
}

export async function saveRecord(module: OperationalModule, target: { id: string } | null, payload: Record<string, unknown>, idempotencyKey: string, fallback: string): Promise<ModuleRecord> {
  const url = target ? `${recordsUrl(module)}/${encodeURIComponent(target.id)}` : recordsUrl(module);
  const body = await requestJson<Envelope<ModuleRecord>>(url, {
    method: target ? "PATCH" : "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  }, fallback);
  return toRecord(body.data);
}

export async function transitionRecord(module: OperationalModule, id: string, state: string, idempotencyKey: string, fallback: string): Promise<ModuleRecord> {
  const body = await requestJson<Envelope<ModuleRecord>>(`${recordsUrl(module)}/${encodeURIComponent(id)}/state`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify({ state }),
  }, fallback);
  return toRecord(body.data);
}

export async function fetchAudit(id: string, signal: AbortSignal, fallback: string): Promise<AuditEvent[]> {
  const body = await requestJson<Envelope<AuditEvent[]>>(`/api/v1/ops/audit-events?entityId=${encodeURIComponent(id)}&pageSize=10`, { signal }, fallback);
  return Array.isArray(body.data) ? body.data : [];
}

export async function fetchLookup(kind: LookupKind, search: string, signal: AbortSignal, fallback: string): Promise<Option[]> {
  const query = new URLSearchParams({ pageSize: "100" });
  if (search.trim()) query.set("search", search.trim());
  if (kind === "shifts") {
    const body = await requestJson<Envelope<ModuleRecord[]>>(`/api/v1/ops/modules/shift_master/records?${query}`, { signal }, fallback);
    return dedupeOptions((body.data ?? []).map((item) => {
      const attrs = item.attributes ?? {};
      const code = String(attrs.shiftCode ?? attrs.code ?? "").trim();
      const name = String(attrs.shiftName ?? attrs.name ?? "").trim();
      return code ? { value: code, label: name ? `${code} · ${name}` : code } : null;
    }));
  }
  const body = await requestJson<Envelope<Array<{ id: string; name: string }>>>(`/api/v1/dossier-lookups/${kind}?${query}`, { signal }, fallback);
  return dedupeOptions((body.data ?? []).map((item) => ({ value: item.id, label: item.name })));
}

export function dedupeOptions(options: ReadonlyArray<string | { value?: unknown; label?: unknown; name?: unknown; id?: unknown } | null | undefined>): Option[] {
  const seenValues = new Set<string>();
  const seenLabels = new Set<string>();
  const result: Option[] = [];
  for (const option of options) {
    if (!option) continue;
    const rawValue = typeof option === "string" ? option : (option.value ?? option.label ?? option.id ?? "");
    const rawLabel = typeof option === "string" ? option : (option.label ?? option.value ?? option.name ?? "");
    const value = String(rawValue).trim() || String(rawLabel).trim();
    const label = String(rawLabel).trim() || value;
    if (!value) continue;
    if (seenValues.has(value.toLowerCase()) || seenLabels.has(label.toLowerCase())) continue;
    seenValues.add(value.toLowerCase());
    seenLabels.add(label.toLowerCase());
    result.push({ value, label });
  }
  return result;
}

/** Which master list a select/lookup field draws from, by its key. */
export function lookupKindFor(field: ModuleField): LookupKind | null {
  const isLookup = field.type === "select" || /select|lookup/i.test(field.control ?? "") || Boolean(field.options?.length);
  if (!isLookup) return null;
  const key = (field.key || "").toLowerCase();
  if (["personid", "employee", "referrerpersonid", "panel", "assigneeid", "allocatedto", "manager", "user", "leaver"].includes(key) || key.includes("person") || (key.includes("employee") && key !== "employeecode")) return "employees";
  if (key.includes("location") || key.includes("site")) return "locations";
  if (["orgunit", "department", "costcenter", "section"].includes(key) || key.includes("department") || key.includes("orgunit")) return "departments";
  if (key.includes("shift") && !key.includes("group") && !key.includes("hour") && !key.includes("night")) return "shifts";
  return null;
}

export function resolveFields(fields: ModuleField[], lookups: Partial<Record<LookupKind, LookupState>>): ResolvedField[] {
  return fields.map((field) => {
    const lookup = lookupKindFor(field);
    const configured = dedupeOptions(field.options ?? []);
    const state = lookup ? lookups[lookup] : undefined;
    const master = state?.status === "ready" ? state.options : [];
    return { ...field, lookup: configured.length ? null : lookup, choices: configured.length ? configured : master };
  });
}

const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

const ALIASES: Record<string, string[]> = {
  location: ["locationId", "location", "worksite", "locationCode"],
  worksite: ["locationId", "location", "worksite", "locationCode"],
  orgunitsection: ["orgUnit", "department", "section", "costCenter"],
  orgunit: ["orgUnit", "department", "section", "costCenter"],
  department: ["orgUnit", "department", "section", "costCenter"],
  section: ["orgUnit", "department", "section", "costCenter"],
  employee: ["personId", "employee", "employeeCode", "employeeId"],
  person: ["personId", "employee", "employeeCode", "employeeId"],
  worker: ["personId", "employee", "employeeCode", "employeeId"],
  date: ["rosterDate", "date", "effectiveDate", "fromDate"],
  rosterdate: ["rosterDate", "date", "effectiveDate", "fromDate"],
  status: ["publishStatus", "status", "state", "recordStatus"],
  publishstatus: ["publishStatus", "status", "state", "recordStatus"],
  starttime: ["startTime"],
  start: ["startTime"],
  endtime: ["endTime"],
  end: ["endTime"],
  shift: ["shiftCode", "shift", "shiftId"],
  shiftcode: ["shiftCode", "shift", "shiftId"],
  form: ["formCode", "form"],
  runtype: ["runType", "run_type", "scope"],
  population: ["population", "employeeCount", "employee_count", "headcount"],
  employees: ["employeeCount", "employee_count", "population", "headcount"],
  employeename: ["employeeName", "employee_name", "name"],
};

/** camelCase ⇄ snake_case, so registry keys match domain-table columns (employee_count ⇄ employeeCount). */
const toSnake = (value: string) => value.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`).replace(/[\s-]+/g, "_").toLowerCase();
const toCamel = (value: string) => value.toLowerCase().replace(/[\s_-]+(\w)/g, (_, letter: string) => letter.toUpperCase());

const LOOKUP_BY_COLUMN: Record<string, LookupKind> = {
  employee: "employees", person: "employees", worker: "employees",
  location: "locations", worksite: "locations",
  orgunitsection: "departments", department: "departments", orgunit: "departments",
  shift: "shifts", shiftcode: "shifts",
};

const present = (value: unknown) => value !== undefined && value !== null && value !== "";

/** Cell text for a registry column; resolves ids to master labels; localised "Not available" when the record has no value. */
export function recordValue(record: ModuleRecord, column: string, module: OperationalModule, lookups: Partial<Record<LookupKind, LookupState>>): string {
  return recordValueOrNull(record, column, module, lookups) ?? missingText();
}

/** Cell text for a registry column, or null when the record holds no value for it. */
export function recordValueOrNull(record: ModuleRecord, column: string, module: OperationalModule, lookups: Partial<Record<LookupKind, LookupState>>): string | null {
  const attrs = record.attributes;
  const key = norm(column);
  let value: unknown = attrs[column];
  if (!present(value)) {
    const field = module.fields.find((item) => norm(item.label || "") === key || norm(item.key || "") === key);
    if (field) value = attrs[field.key];
  }
  if (!present(value) && ALIASES[key]) value = ALIASES[key].map((alias) => attrs[alias]).find(present);
  if (!present(value)) {
    const field = module.fields.find((item) => norm(item.label || "") === key || norm(item.key || "") === key);
    const candidates = [column, field?.key].filter((name): name is string => Boolean(name)).flatMap((name) => [toSnake(name), toCamel(name)]);
    value = candidates.map((name) => attrs[name]).find(present);
  }
  if (!present(value) && (key === "period" || key === "periodfromto")) {
    value = attrs.periodFromPeriodTo ?? attrs.period ?? (attrs.startTime && attrs.endTime ? `${String(attrs.startTime)} – ${String(attrs.endTime)}` : undefined);
  }
  if (!present(value) && key === "assignment") value = [attrs.designation, attrs.location].filter(present).join(" · ") || undefined;
  if (!present(value) && (key === "status" || key === "publishstatus")) value = record.status;
  if (!present(value)) return null;
  const text = Array.isArray(value) ? value.map(String).join(", ") : String(value);
  const kind = LOOKUP_BY_COLUMN[key];
  const state = kind ? lookups[kind] : undefined;
  if (state?.status === "ready") {
    const match = state.options.find((option) => option.value === text);
    if (match) return match.label;
  }
  return formatMoneyText(text);
}

/** Amounts arrive as "145541.00 INR" (server field maps); show them in the page locale's currency format. */
const MONEY_TEXT = /^(-?\d+(?:\.\d+)?) ([A-Z]{3})$/;
export function formatMoneyText(text: string, locale = typeof document === "undefined" ? undefined : document.documentElement.lang || undefined): string {
  const match = MONEY_TEXT.exec(text);
  if (!match) return text;
  try {
    return new Intl.NumberFormat(locale, { style: "currency", currency: match[2], minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(match[1]));
  } catch {
    // Unknown ISO code: keep the server's text rather than guess a symbol.
    return text;
  }
}

/** Server-relative link to a record's PDF when the register links a document (payslips). */
export function recordPdfUrl(record: ModuleRecord): string | null {
  const id = record.attributes.documentId;
  return typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id) ? `/api/v1/documents/library/${id}/file` : null;
}

export function currentState(record: ModuleRecord | null, module: OperationalModule): string | null {
  if (!record) return null;
  const raw = [record.attributes.state, record.attributes.status, record.attributes.publishStatus, record.status].find((value) => typeof value === "string" && value);
  if (typeof raw !== "string") return null;
  return module.states.find((state) => state.toLowerCase() === raw.toLowerCase()) ?? raw;
}

/** Payload with derived period text, ready for the server schema. */
export function buildPayload(values: Record<string, unknown>): Record<string, unknown> {
  const payload = { ...values };
  if (payload.startTime && payload.endTime && !payload.periodFromPeriodTo) payload.periodFromPeriodTo = `${String(payload.startTime)} - ${String(payload.endTime)}`;
  return payload;
}

/** Human heading for a record: its reference or name, else the first registry column with a value. Never the raw id. */
export function recordHeading(record: ModuleRecord, module: OperationalModule, lookups: Partial<Record<LookupKind, LookupState>>): string {
  const attrs = record.attributes;
  const named = [attrs.reference, attrs.name, attrs.title, attrs.employeeName, attrs.period].find((value) => typeof value === "string" && value.trim() !== "");
  if (typeof named === "string") return named;
  for (const column of module.columns) {
    const value = recordValueOrNull(record, column, module, lookups);
    if (value !== null) return value;
  }
  return module.title;
}
