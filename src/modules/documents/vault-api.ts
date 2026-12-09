"use client";

import useSWR from "swr";
import { ApiError, fileUrl } from "./data";
import { departmentNameMap, type DepartmentRecord } from "./vault-model";

/**
 * Extra reads for the vault screen:
 *   GET  /api/v1/organization/tree          department code → name (the organisation master)
 *   GET  /api/v1/documents/vault/{id}       version history and audit trail of one document
 *   POST /api/v1/documents/{id}/verify      record a verification decision (server enforces permission)
 */

const SWR_OPTIONS = { revalidateOnFocus: false, shouldRetryOnError: false } as const;

async function readBody<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(body?.error?.message ?? String(response.status), response.status);
  return body as T;
}

/** Department names; a failed read (e.g. a self-service role) leaves the map empty, values then show as stored. */
export function useDepartmentNames() {
  const result = useSWR("/api/v1/organization/tree", async (url: string) => {
    const body = await readBody<{ data?: { departments?: DepartmentRecord[] } }>(await fetch(url, { cache: "no-store", credentials: "same-origin" }));
    return departmentNameMap(body.data?.departments);
  }, SWR_OPTIONS);
  return result.data ?? EMPTY_NAMES;
}
const EMPTY_NAMES: ReadonlyMap<string, string> = new Map();

export type VaultVersion = { id: string; created_at: string; attributes: { version?: number; file_name?: string; size_bytes?: number; mime?: string } | null };
export type VaultAudit = { id: string; action: string; reason: string | null; created_at: string };
export type VaultRecord = { versions: VaultVersion[]; auditTrail: VaultAudit[]; rejection_reason: string | null };

export function useVaultRecord(id: string | null) {
  return useSWR(id ? `/api/v1/documents/vault/${id}` : null, async (url: string) => {
    const body = await readBody<{ data: VaultRecord }>(await fetch(url, { cache: "no-store", credentials: "same-origin" }));
    return { versions: body.data.versions ?? [], auditTrail: body.data.auditTrail ?? [], rejection_reason: body.data.rejection_reason ?? null };
  }, SWR_OPTIONS);
}

export type VerifyDecision = "verified" | "rejected";
export const REJECTION_REASON_MIN = 10;
export const VERIFY_REASON_MIN = 3;

export async function verifyDocument(id: string, decision: VerifyDecision, reason: string): Promise<void> {
  await readBody(await fetch(`/api/v1/documents/${id}/verify`, {
    method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ decision, reason: reason.trim() }),
  }));
}

/** One download per file (the API serves each document separately; there is no archive endpoint). */
export function downloadFiles(ids: ReadonlyArray<string>) {
  for (const id of ids) {
    const anchor = document.createElement("a");
    anchor.href = fileUrl(id, true);
    anchor.rel = "noopener";
    anchor.download = "";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
}
