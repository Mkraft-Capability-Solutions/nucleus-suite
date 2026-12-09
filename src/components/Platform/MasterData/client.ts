import { DemoDataError, type Result } from "../DemoData/client";
import type { ProblemDetails } from "../DemoData/types";

/** Typed client for the platform master-data API (RFC 9457 problems on error). */
export const MASTER_DATA_API = {
  defaults: "/api/v1/platform/master-data/defaults",
  preview: "/api/v1/platform/master-data/preview",
  generate: "/api/v1/platform/master-data/generate",
} as const;

export type MasterProfileInput = Record<string, unknown> & { tenantSlug: string; country: string; locales: string[]; defaultLocale: string };
export type MasterOptions = { countries: string[]; locales: string[]; entityKinds: string[]; payKinds: string[] };
export type MasterDefaults = { profile: MasterProfileInput; options: MasterOptions };
export type TableOutcome = { table: string; planned: number; existing: number; inserted: number };
export type MasterResult = { batchId: string; tenantSlug: string; write: boolean; tables: TableOutcome[] };

async function call<T>(url: string, init: RequestInit, fallback: string): Promise<Result<T>> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init, headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) } });
  } catch {
    return { ok: false, error: new DemoDataError(fallback, 0, null) };
  }
  const payload: unknown = await response.json().catch(() => null);
  const body = payload && typeof payload === "object" ? (payload as { data?: unknown } & ProblemDetails) : null;
  if (!response.ok) return { ok: false, error: new DemoDataError(body?.detail || body?.title || fallback, response.status, body) };
  return body?.data ? { ok: true, data: body.data as T } : { ok: false, error: new DemoDataError(fallback, response.status, null) };
}

export const fetchMasterDefaults = (tenant: string, fallback: string) =>
  call<MasterDefaults>(`${MASTER_DATA_API.defaults}?tenant=${encodeURIComponent(tenant)}`, { method: "GET" }, fallback);

export const previewMaster = (profile: MasterProfileInput, fallback: string) =>
  call<MasterResult>(MASTER_DATA_API.preview, { method: "POST", body: JSON.stringify(profile) }, fallback);

export const generateMaster = (profile: MasterProfileInput, idempotencyKey: string, fallback: string) =>
  call<MasterResult>(MASTER_DATA_API.generate, { method: "POST", body: JSON.stringify(profile), headers: { "Idempotency-Key": idempotencyKey } }, fallback);
