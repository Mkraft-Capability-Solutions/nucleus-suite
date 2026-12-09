import type { FormValues, Rows } from "./fields";

/**
 * Local draft of the create form, kept in this browser tab only (sessionStorage: gone when the tab
 * closes) and scoped to the signed-in user. National IDs, bank and account details are never written.
 */
export const DRAFT_EXCLUDED_KEYS: ReadonlySet<string> = new Set([
  "aadhaarToken", "panToken", "passportToken", "uan", "esiIp", "npsPran", "voterId", "drivingLicence",
  "accountToken", "accountConfirm", "ifsc", "bankName", "bankBranch", "workPermitNo",
]);
const DRAFT_PREFIX = "ecw-draft";
const EXCLUDED_ROW_KEYS = new Set(["prevUan"]);

export type Draft = { savedAt: string; values: FormValues; rows: Rows };

function scopeKey(): string {
  try {
    const raw = window.localStorage.getItem("nucleus_user");
    const user = raw ? (JSON.parse(raw) as { id?: unknown; tenantId?: unknown; tenant_id?: unknown }) : null;
    const tenant = String(user?.tenantId ?? user?.tenant_id ?? "");
    const id = String(user?.id ?? "");
    return `${DRAFT_PREFIX}:${tenant}:${id}`;
  } catch {
    return DRAFT_PREFIX;
  }
}

export function saveDraft(values: FormValues, rows: Rows, now: Date): Draft | null {
  const safeValues = Object.fromEntries(Object.entries(values).filter(([key]) => !DRAFT_EXCLUDED_KEYS.has(key)));
  const safeRows = Object.fromEntries(Object.entries(rows).map(([group, list]) => [group, list.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => !EXCLUDED_ROW_KEYS.has(key))))])) as Rows;
  const draft: Draft = { savedAt: now.toISOString(), values: safeValues, rows: safeRows };
  try {
    window.sessionStorage.setItem(scopeKey(), JSON.stringify(draft));
    return draft;
  } catch {
    return null;
  }
}

export function loadDraft(): Draft | null {
  try {
    const raw = window.sessionStorage.getItem(scopeKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Draft>;
    if (!parsed.values || !parsed.rows || typeof parsed.savedAt !== "string") return null;
    return { savedAt: parsed.savedAt, values: parsed.values, rows: parsed.rows };
  } catch {
    return null;
  }
}

export function clearDraft(): void {
  try { window.sessionStorage.removeItem(scopeKey()); } catch { /* storage unavailable: nothing was stored */ }
}
