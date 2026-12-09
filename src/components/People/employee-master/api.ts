import type { EmployeeMasterView, FieldIssue, PatchEmployeeMaster } from "@/lib/employee-master/contract";

/**
 * Client for GET/PATCH /api/v1/people/:id/master, the legal-entity list and the caller's identity context.
 * GET is single-flight and briefly cached per employee so the profile header badges and the Employee
 * master tab share one request (the server logs every full visa-number read, so duplicate GETs would
 * record views that never happened). Tenant switches do a full page load, which drops this cache.
 */

export type ApiFailure = { ok: false; status: number; code: string; details: FieldIssue[] };
export type ApiResult<T> = { ok: true; data: T } | ApiFailure;
export type LegalEntityOption = { id: string; code: string; legal_name: string; currency_code: string | null; status: string };
export type IdentityContext = { permissions?: string[]; roles?: string[] } | null;

/** How long a loaded employee master is reused before the next GET (milliseconds). */
export const MASTER_CACHE_TTL_MS = 30_000;

type ErrorBody = { error?: { code?: string; details?: FieldIssue[] } };

async function request<T>(url: string, init?: RequestInit): Promise<ApiResult<T>> {
  let response: Response;
  try {
    response = await fetch(url, { cache: "no-store", credentials: "same-origin", ...init });
  } catch {
    return { ok: false, status: 0, code: "NETWORK", details: [] };
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (body as ErrorBody | null)?.error;
    return { ok: false, status: response.status, code: error?.code ?? `HTTP_${response.status}`, details: Array.isArray(error?.details) ? error.details : [] };
  }
  return { ok: true, data: body as T };
}

const masterUrl = (employeeId: string) => `/api/v1/people/${encodeURIComponent(employeeId)}/master`;
const cache = new Map<string, { at: number; promise: Promise<ApiResult<EmployeeMasterView>> }>();

export function loadEmployeeMaster(employeeId: string, force = false): Promise<ApiResult<EmployeeMasterView>> {
  const hit = cache.get(employeeId);
  if (!force && hit && Date.now() - hit.at < MASTER_CACHE_TTL_MS) return hit.promise;
  const promise = request<{ data: EmployeeMasterView }>(masterUrl(employeeId)).then((result): ApiResult<EmployeeMasterView> => ("data" in result ? { ok: true, data: result.data.data } : result));
  cache.set(employeeId, { at: Date.now(), promise });
  void promise.then((result) => { if (!("data" in result)) cache.delete(employeeId); });
  return promise;
}

export async function patchEmployeeMaster(employeeId: string, patch: PatchEmployeeMaster, idempotencyKey: string): Promise<ApiResult<EmployeeMasterView>> {
  const result = await request<{ data: EmployeeMasterView }>(masterUrl(employeeId), {
    method: "PATCH",
    headers: { "content-type": "application/json", "idempotency-key": idempotencyKey },
    body: JSON.stringify(patch),
  });
  if (!("data" in result)) return result;
  const view = result.data.data;
  cache.set(employeeId, { at: Date.now(), promise: Promise.resolve({ ok: true, data: view }) });
  notifyMasterChanged(employeeId);
  return { ok: true, data: view };
}

export async function loadLegalEntities(): Promise<ApiResult<LegalEntityOption[]>> {
  const result = await request<{ data: { items?: LegalEntityOption[] } }>("/api/v1/organization/legal-entities");
  return ("data" in result) ? { ok: true, data: result.data.data.items ?? [] } : result;
}

export async function loadIdentityContext(): Promise<ApiResult<IdentityContext>> {
  const result = await request<{ context?: IdentityContext }>("/api/v1/identity/context");
  return ("data" in result) ? { ok: true, data: result.data.context ?? null } : result;
}

/** Window event fired after a successful save so other views of the same employee (header badges) refresh. */
export const MASTER_CHANGED_EVENT = "nucleus:employee-master-changed";

function notifyMasterChanged(employeeId: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent<string>(MASTER_CHANGED_EVENT, { detail: employeeId }));
}

/** Locale-key suffix for a failed request (components.People.EmployeeMaster.error_<suffix>). */
export function failureKey(failure: ApiFailure): "network" | "forbidden" | "notFound" | "versionConflict" | "idempotency" | "validation" | "generic" {
  if (failure.status === 0) return "network";
  if (failure.code === "VERSION_CONFLICT") return "versionConflict";
  if (failure.code === "IDEMPOTENCY_CONFLICT") return "idempotency";
  if (failure.status === 401 || failure.status === 403) return "forbidden";
  if (failure.status === 404) return "notFound";
  if (failure.status === 400 || failure.status === 422) return "validation";
  return "generic";
}
