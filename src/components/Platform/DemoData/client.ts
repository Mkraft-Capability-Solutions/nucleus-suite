import { asReport } from "./report";
import type { DemoDataReport, DemoDataRequest, PlatformTenant, ProblemDetails } from "./types";
import { userErrorMessage } from "@/lib/errors/user-message";

/** Typed client for the platform demo-data API. Errors are RFC 9457 problems (legacy `{ error }` envelopes also accepted). */

export const DEMO_DATA_API = {
  preview: "/api/v1/platform/demo-data/preview",
  run: "/api/v1/platform/demo-data/run",
  batches: "/api/v1/platform/demo-data/batches",
  tenants: "/api/v1/platform/tenants",
} as const;

export class DemoDataError extends Error {
  readonly status: number;
  readonly problem: ProblemDetails | null;
  constructor(message: string, status: number, problem: ProblemDetails | null) {
    super(message);
    this.name = "DemoDataError";
    this.status = status;
    this.problem = problem;
  }
}

export type Result<T> = { ok: true; data: T; error?: undefined } | { ok: false; data?: undefined; error: DemoDataError };

function problemOf(payload: unknown): ProblemDetails | null {
  if (!payload || typeof payload !== "object") return null;
  const body = payload as Record<string, unknown>;
  if (typeof body.title === "string" || typeof body.detail === "string") return body as ProblemDetails;
  const legacy = body.error;
  if (legacy && typeof legacy === "object") {
    const { message, details } = legacy as { message?: unknown; details?: unknown };
    return {
      title: typeof message === "string" ? message : undefined,
      detail: typeof message === "string" ? message : undefined,
      ...(Array.isArray(details) ? { details: details as NonNullable<ProblemDetails["details"]> } : {}),
    };
  }
  return null;
}

async function call<T>(url: string, init: RequestInit, parse: (payload: unknown) => T | null, fallback: string): Promise<Result<T>> {
  let response: Response;
  try {
    response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...init, headers: { Accept: "application/json", ...(init.body ? { "Content-Type": "application/json" } : {}), ...(init.headers ?? {}) } });
  } catch {
    return { ok: false, error: new DemoDataError(userErrorMessage(new TypeError(fallback)), 0, null) };
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const problem = problemOf(payload);
    return { ok: false, error: new DemoDataError(userErrorMessage({ status: response.status }), response.status, problem) };
  }
  const data = parse(payload);
  return data === null ? { ok: false, error: new DemoDataError(fallback, response.status, null) } : { ok: true, data };
}

export function previewDemoData(body: DemoDataRequest, fallback: string): Promise<Result<DemoDataReport>> {
  return call(DEMO_DATA_API.preview, { method: "POST", body: JSON.stringify({ ...body, dryRun: true }) }, asReport, fallback);
}

export function runDemoData(body: DemoDataRequest, idempotencyKey: string, fallback: string): Promise<Result<DemoDataReport>> {
  return call(DEMO_DATA_API.run, { method: "POST", body: JSON.stringify(body), headers: { "Idempotency-Key": idempotencyKey } }, asReport, fallback);
}

function listOf(payload: unknown): unknown[] | null {
  if (Array.isArray(payload)) return payload;
  if (payload && typeof payload === "object") {
    const body = payload as { data?: unknown; items?: unknown };
    if (Array.isArray(body.data)) return body.data;
    if (Array.isArray(body.items)) return body.items;
    if (body.data && typeof body.data === "object" && Array.isArray((body.data as { items?: unknown }).items)) return (body.data as { items: unknown[] }).items;
  }
  return null;
}

export function listBatches(fallback: string): Promise<Result<DemoDataReport[]>> {
  return call(DEMO_DATA_API.batches, { method: "GET" }, (payload) => {
    const list = listOf(payload);
    return list ? list.map(asReport).filter((item): item is DemoDataReport => item !== null) : null;
  }, fallback);
}

export function listTenants(fallback: string): Promise<Result<PlatformTenant[]>> {
  return call(DEMO_DATA_API.tenants, { method: "GET" }, (payload) => {
    const list = listOf(payload);
    return list
      ? list.flatMap((item) => {
          if (!item || typeof item !== "object") return [];
          const t = item as Partial<PlatformTenant>;
          return typeof t.slug === "string" && typeof t.name === "string" ? [{ id: String(t.id ?? t.slug), name: t.name, slug: t.slug, status: String(t.status ?? "active") }] : [];
        })
      : null;
  }, fallback);
}

export function newIdempotencyKey(): string {
  return crypto.randomUUID();
}

/** Triggers a browser download of text content. */
export function downloadText(fileName: string, text: string, mime = "application/json"): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => (typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("read")));
    reader.onerror = () => reject(reader.error ?? new Error("read"));
    reader.readAsDataURL(file);
  });
}
