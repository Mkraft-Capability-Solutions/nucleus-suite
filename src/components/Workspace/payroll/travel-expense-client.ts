"use client";

import type { WriteResult } from "./payroll-client";

/**
 * Client calls for the travel & expense desk (`/api/v1/travel-expense/**`). Reads go through `useResource`;
 * writes send an Idempotency-Key (kept by the caller for retries of the same submit) and, for transitions on an
 * existing record, the If-Match version it was read at, so a stale screen can never double-approve.
 */

export const DESK_ENDPOINTS = {
  context: "/api/v1/travel-expense/context",
  travel: "/api/v1/travel-expense/travel",
  claims: "/api/v1/travel-expense/claims",
  claimsExport: "/api/v1/travel-expense/claims/export",
  receipts: "/api/v1/travel-expense/receipts",
  people: "/api/v1/people?pageSize=100",
} as const;

/** Page size the desk lists read (the API's own maximum). */
export const DESK_PAGE_SIZE = 100;

export function deskListPath(base: string, view: string, status: string): string {
  const params = new URLSearchParams({ view, pageSize: String(DESK_PAGE_SIZE) });
  if (status) params.set("status", status);
  return `${base}?${params.toString()}`;
}

/** A field problem from the desk API; `messageKey` names a policy issue the UI labels in the user's language. */
export type DeskProblemDetail = { field: string; issue: string; messageKey?: string };
export type DeskWriteResult<T> = Omit<WriteResult<T>, "details"> & { details: DeskProblemDetail[] };

type ProblemEnvelope = { data?: unknown; error?: { message?: string; details?: DeskProblemDetail[] } };

export async function deskSend<T>(path: string, body: unknown, options: { key: string; version?: number; fallbackError: string }): Promise<DeskWriteResult<T>> {
  const headers: Record<string, string> = { "Content-Type": "application/json", "Idempotency-Key": options.key };
  if (options.version !== undefined) headers["If-Match"] = String(options.version);
  let response: Response;
  try {
    response = await fetch(path, { method: "POST", headers, body: JSON.stringify(body) });
  } catch {
    return { ok: false, data: null, message: options.fallbackError, details: [] };
  }
  const payload = (await response.json().catch(() => null)) as ProblemEnvelope | null;
  if (!response.ok || !payload || payload.data === undefined) {
    return { ok: false, data: null, message: payload?.error?.message || options.fallbackError, details: payload?.error?.details ?? [] };
  }
  return { ok: true, data: payload.data as T, message: "", details: [] };
}

/** File → base64 (without the data-URL prefix) for the receipt upload body. */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      resolve(result.slice(result.indexOf(",") + 1));
    };
    reader.onerror = () => reject(reader.error ?? new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

/** Download the finance register CSV; resolves false when the server refused. */
export async function downloadClaimsCsv(status: string): Promise<boolean> {
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  const response = await fetch(`${DESK_ENDPOINTS.claimsExport}${params.size > 0 ? `?${params.toString()}` : ""}`).catch(() => null);
  if (!response || !response.ok) return false;
  const disposition = response.headers.get("content-disposition") ?? "";
  const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? "expense-claims.csv";
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
  return true;
}
