"use client";

import useSWR, { type SWRConfiguration } from "swr";
import { userErrorMessage } from "@/lib/errors/user-message";

/**
 * Reads for the Core HR module. Every hook calls an existing API route; nothing is synthesised.
 * A failed request surfaces as `error` (with the API's message and status), never as empty data.
 */

/** Namespace of the strings shared by the Core HR screens. */
export const CORE_HR_NS = "modules.CoreHr.Common";
const HTTP_FORBIDDEN = 403;
const MONTHS_PER_YEAR = 12;
const DATE_PREFIX_LENGTH = 10;

type Translate = (namespace: string, key: string, params?: Record<string, string | number>) => string;

/** `message` is the server's own text, or "" when it gave none: show `apiMessage()` for the localized fallback. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** The text to show for a failed request: the server's message, else a localized one. */
export function apiMessage(t: Translate, error: unknown, kind: "load" | "save" = "load"): string {
  if (error instanceof ApiError && error.status === HTTP_FORBIDDEN) return t(CORE_HR_NS, "error_forbidden");
  return kind === "save" ? userErrorMessage(error) : userErrorMessage(error);
}

export async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin" });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(userErrorMessage({ status: response.status }), response.status);
  }
  return body as T;
}

export async function sendJson<T>(url: string, method: "POST" | "PATCH", payload: unknown, idempotent = false): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (idempotent) headers["Idempotency-Key"] = crypto.randomUUID();
  const response = await fetch(url, { method, credentials: "same-origin", headers, body: JSON.stringify(payload) });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const details: Array<{ field: string; issue: string }> = body?.error?.details ?? [];
    throw new ApiError(userErrorMessage({ status: response.status }), response.status);
  }
  return body as T;
}

const options: SWRConfiguration = { revalidateOnFocus: false, shouldRetryOnError: false };

/* ------------------------------------------------------------------ */
/* Shapes returned by the APIs                                         */
/* ------------------------------------------------------------------ */

export type DirectoryStatus = "active" | "on_leave" | "separated" | "archived";

export type DirectoryRow = {
  id: string;
  employee_code: string;
  first_name: string;
  last_name: string;
  designation: string | null;
  department: string | null;
  location: string | null;
  band: string | null;
  worker_class: string | null;
  manager_code: string | null;
  manager_name: string | null;
  joining_date: string | null;
  work_email: string | null;
  record_status: string;
  status: DirectoryStatus;
};

export type LegalEntityRow = { id: string; code: string; legal_name: string; currency_code: string | null; status: string; headcount: number };
export type LocationRow = { id: string; code: string; name: string; city: string | null; state: string | null; establishment_type: string | null; headcount: number };
export type AuditRow = { id: string; action: string; entity_type: string; entity_id: string | null; reason: string | null; created_at: string };
export type PeopleSummary = {
  activeEmployees: number; sanctionedOpen: number | null; documentsTotal: number | null; documentsVerified: number | null;
  verifiedPercent: number | null; auditEvents: number | null;
};

export type PeoplePayload = {
  directory: DirectoryRow[];
  summary: PeopleSummary;
  legalEntities: LegalEntityRow[] | null;
  locations: LocationRow[] | null;
  auditTrail: AuditRow[] | null;
};

export type PositionRow = {
  id: string; code: string; title: string; department: string; location: string; cost_centre: string; worker_class: string | null;
  fte: number | null; available_from: string | null; budget_cost_minor: number | null; effective_from: string | null;
  incumbent_code: string | null; incumbent_name: string | null; vacancy: "filled" | "vacant"; status: string; record_status: string;
};

export type DocumentRow = {
  id: string; title: string; code: string; document_type: string; classification: string | null; employee_code: string | null;
  employee_name: string | null; issued_on: string | null; expires_on: string | null; verification: string; status: string;
  rejection_reason: string | null;
};

/** Row returned by `/api/v1/organization/sanctioned-strength` (shape owned by the server module). */
export type SanctionedRow = import("@/server/organization/sanctioned-strength").SanctionedStrengthRow;

export type OrgNode = {
  id: string; employeeCode: string; firstName: string; lastName: string; designation: string; department: string; location: string;
  status: string; managerId: string | null; children?: OrgNode[];
};

export type EmployeeRecord = {
  id: string; version: number; employeeCode: string; firstName: string; lastName: string; workEmail: string | null; designation: string | null;
  department: string | null; location: string | null; category: string | null; status: string | null; joiningDate: string | null;
  basicSalary: { amount: string; minor?: number; currency: string } | null; salaryMasked?: boolean; currency?: string; metadata: Record<string, unknown>;
  identity?: EmployeeIdentity;
};

/** Statutory and contact columns of the employee record (national IDs and account numbers reduced to the last four characters). */
export type EmployeeIdentity = {
  dateOfBirth: string | null; panLast4: string | null; aadhaarLast4: string | null; uan: string | null; esicNumber: string | null;
  bankName: string | null; bankIfsc: string | null; bankAccountLast4: string | null;
  emergencyContactName: string | null; emergencyContactPhone: string | null; emergencyContactRelation: string | null;
  workerCategory: string | null; otEligibility: string | null; hasRestDays: boolean | null;
  probationEndDate?: string | null; costCenter?: string | null; gender?: string | null; nationality?: string | null;
  bloodGroup?: string | null; maritalStatus?: string | null; legalEntityName?: string | null; shiftName?: string | null;
  personalEmail?: string | null; mobile?: string | null; alternateMobile?: string | null;
  presentAddress?: string | null; permanentAddress?: string | null; activeLoans?: number | null;
};

export type LeaveBalancesPayload = { employeeId: string; balances: Record<string, number>; used: Record<string, number> };
export type LoanRow = { id: string; employee_id: string; principal_minor: number; outstanding_minor: number; status?: string };

export type TimelinePayload = { employee: Record<string, unknown>; state: string; onLeave: boolean | null; auditTrail: AuditRow[] };

/* ------------------------------------------------------------------ */
/* Hooks                                                               */
/* ------------------------------------------------------------------ */

export function usePeople() {
  return useSWR("/api/v1/people/directory", (url: string) => getJson<{ data: PeoplePayload }>(url).then((body) => body.data), options);
}

/** A department master record (GET /api/v1/organization/departments, attributes code + name). */
export type DepartmentRecord = { id: string; attributes: { code?: string; name?: string } | null };
/** Largest page the record lists serve; the department master is read in one page. */
const MASTER_PAGE_SIZE = 100;

export function useDepartments(enabled = true) {
  return useSWR(enabled ? `/api/v1/organization/departments?pageSize=${MASTER_PAGE_SIZE}` : null, (url: string) => getJson<{ data: DepartmentRecord[] }>(url).then((body) => body.data), options);
}

export function usePositions(enabled = true) {
  return useSWR(enabled ? "/api/v1/organization/positions/register" : null, (url: string) => getJson<{ data: PositionRow[] }>(url).then((body) => body.data), options);
}

export function useSanctionedStrength(enabled = true) {
  return useSWR(enabled ? "/api/v1/organization/sanctioned-strength" : null, (url: string) => getJson<{ data: SanctionedRow[] }>(url).then((body) => body.data), options);
}

export function useDocuments(enabled = true) {
  return useSWR(enabled ? "/api/v1/documents/vault" : null, (url: string) => getJson<{ data: DocumentRow[] }>(url).then((body) => body.data), options);
}

export function useOrgChart(enabled = true) {
  return useSWR(enabled ? "/api/v1/org-chart" : null, (url: string) => getJson<{ data: { roots: OrgNode[] } }>(url).then((body) => body.data.roots ?? []), options);
}

export function useEmployee(id: string | null) {
  return useSWR(id ? `/api/v1/people/${encodeURIComponent(id)}` : null, (url: string) => getJson<{ data: EmployeeRecord }>(url).then((body) => body.data), options);
}

export function useLeaveBalances(employeeId: string | null) {
  return useSWR(employeeId ? `/api/v1/leave-balances?employeeId=${encodeURIComponent(employeeId)}` : null, (url: string) => getJson<{ data: LeaveBalancesPayload }>(url).then((body) => body.data), options);
}

export function useEmployeeLoans(employeeId: string | null) {
  return useSWR(employeeId ? `/api/v1/loans?employeeId=${encodeURIComponent(employeeId)}` : null, (url: string) => getJson<{ data: LoanRow[] }>(url).then((body) => body.data ?? []), options);
}

export type LeaveRequestRow = { id: string; leave_type: string; starts_on: string; ends_on: string; requested_days: number; status: string; reason: string | null };

export function useEmployeeLeaveRequests(employeeId: string | null) {
  return useSWR(employeeId ? `/api/v1/leave-requests?employeeId=${encodeURIComponent(employeeId)}` : null, (url: string) => getJson<{ data: LeaveRequestRow[] }>(url).then((body) => body.data ?? []), options);
}

export function useTimeline(id: string | null) {
  return useSWR(id ? `/api/v1/people/${encodeURIComponent(id)}/timeline` : null, (url: string) => getJson<{ data: TimelinePayload }>(url).then((body) => body.data), options);
}

/** A dossier resource (contacts, emergency, dependants, bank, tax, employments) for one employee. */
export function useDossier(resource: string, employeeId: string | null) {
  return useSWR(
    employeeId ? `/api/v1/dossier/${resource}?employeeId=${encodeURIComponent(employeeId)}` : null,
    (url: string) => getJson<{ data: Array<{ id: string; attributes?: Record<string, unknown> } & Record<string, unknown>> }>(url).then((body) => body.data ?? []),
    options,
  );
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

/** "2024-04-01" → "1 Apr 2024" in the active locale; anything else unchanged. */
export function formatDate(value: string | null | undefined, locale?: string): string {
  if (!value) return "";
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (!match) return value;
  return new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))));
}

export function formatDateTime(value: string | null | undefined, locale?: string): string {
  if (!value) return "";
  // Postgres text timestamps look like "2026-11-20 15:19:28.318636+00": make them ISO 8601.
  const iso = value.trim().replace(" ", "T").replace(/([+-]\d{2})$/, "$1:00");
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return value;
  return `${formatDate(date.toISOString().slice(0, DATE_PREFIX_LENGTH), locale)}, ${date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}`;
}

export function fullName(row: { first_name?: string; last_name?: string; firstName?: string; lastName?: string }, unnamed = ""): string {
  return `${row.first_name ?? row.firstName ?? ""} ${row.last_name ?? row.lastName ?? ""}`.replace(/\s+/g, " ").trim() || unnamed;
}

/** "audit.people.update" → "People update". */
export function humanise(code: string | null | undefined): string {
  const text = String(code ?? "").replace(/[._-]+/g, " ").trim();
  if (!text) return "";
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
}

/** Badge tone per directory status; the text comes from `statusLabel`. */
export const STATUS_LABELS: Record<DirectoryStatus, { tone: "success" | "info" | "neutral" | "warning" }> = {
  active: { tone: "success" },
  on_leave: { tone: "info" },
  separated: { tone: "neutral" },
  archived: { tone: "neutral" },
};

export const statusLabel = (t: Translate, status: DirectoryStatus): string => t(CORE_HR_NS, `status_${status}`);

/** Record codes that have their own wording; any other code is humanised from the code itself. */
const KNOWN_CODES = [
  "filled", "vacant", "frozen", "verified", "pending_verification", "rejected", "expired", "replaced", "over_plan", "at_limit", "within_headroom",
] as const;

export function codeLabel(t: Translate, code: string | null | undefined): string {
  const value = String(code ?? "");
  return (KNOWN_CODES as readonly string[]).includes(value) ? t(CORE_HR_NS, `code_${value}`) : humanise(value);
}

/** The employee directory as a CSV download; headers and status come from the active language. */
export function directoryCsv(t: Translate, rows: Array<DirectoryRow & { name: string }>): { fileName: string; headers: string[]; rows: string[][] } {
  const headers = ["code", "name", "designation", "department", "location", "manager", "joined", "status", "email"].map((key) => t(CORE_HR_NS, `csv_${key}`));
  return {
    fileName: `${t(CORE_HR_NS, "csv_file")}-${new Date().toISOString().slice(0, DATE_PREFIX_LENGTH)}.csv`,
    headers,
    rows: rows.map((row) => [row.employee_code, row.name, row.designation ?? "", row.department ?? "", row.location ?? "", row.manager_name ?? "", row.joining_date ?? "", statusLabel(t, row.status), row.work_email ?? ""]),
  };
}

/** Whole years and months of service from a joining date. */
export function tenure(t: Translate, joiningDate: string | null | undefined, today = new Date()): string {
  if (!joiningDate) return "";
  const start = new Date(`${joiningDate.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || start > today) return "";
  let months = (today.getUTCFullYear() - start.getUTCFullYear()) * MONTHS_PER_YEAR + (today.getUTCMonth() - start.getUTCMonth());
  if (today.getUTCDate() < start.getUTCDate()) months -= 1;
  const years = Math.floor(months / MONTHS_PER_YEAR);
  const rest = months % MONTHS_PER_YEAR;
  if (years === 0 && rest === 0) return t(CORE_HR_NS, "tenure_less");
  return [years ? t(CORE_HR_NS, "tenure_years", { count: years }) : "", rest ? t(CORE_HR_NS, "tenure_months", { count: rest }) : ""].filter(Boolean).join(" ");
}
