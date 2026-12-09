/**
 * Types and pure helpers of the policy handbook viewer (no React): status order and tone, grouping the
 * table of contents, search matching and splitting a title for highlighting. Unit tested in policy-handbook.test.ts.
 */

export type PolicyStatus = "published" | "pending_acknowledgement" | "acknowledged" | "overdue";
export type PolicyRow = {
  id: string; policy: string; policy_code: string; policy_version: string | null; audience: string;
  published_from: string | null; due_on: string | null; audience_count: number; acknowledged_count: number;
  acknowledged_on: string | null; status: PolicyStatus;
};

export const POLICY_NS = "components.Policies.PolicyHandbookModal";
/** Mirrors the acknowledgement comment limit of POST /api/v1/policy-acknowledgements/{id}/acknowledge. */
export const COMMENT_MAX = 500;

/** Contents order: what needs the reader first. */
export const STATUS_ORDER: readonly PolicyStatus[] = ["overdue", "pending_acknowledgement", "published", "acknowledged"];

export const STATUS_KEYS: Record<PolicyStatus, [string, string]> = {
  published: ["text_status_published", "Published"],
  pending_acknowledgement: ["text_status_pending", "Awaiting your acknowledgement"],
  acknowledged: ["text_status_acknowledged", "Acknowledged"],
  overdue: ["text_status_overdue", "Overdue"],
};

export const STATUS_TONE: Record<PolicyStatus, "info" | "warn" | "ok" | "danger"> = {
  published: "info",
  pending_acknowledgement: "warn",
  acknowledged: "ok",
  overdue: "danger",
};

export function matchesQuery(row: PolicyRow, query: string): boolean {
  const needle = query.trim().toLowerCase();
  return !needle || `${row.policy} ${row.policy_code} ${row.audience}`.toLowerCase().includes(needle);
}

/** Rows grouped by status in STATUS_ORDER, empty groups left out, row order kept. */
export function groupByStatus(rows: readonly PolicyRow[]): Array<{ status: PolicyStatus; rows: PolicyRow[] }> {
  return STATUS_ORDER.map((status) => ({ status, rows: rows.filter((row) => row.status === status) })).filter((group) => group.rows.length > 0);
}

/** Splits text into plain and matching parts (case-insensitive) so the matches can be highlighted. */
export function highlightParts(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const needle = query.trim().toLowerCase();
  if (!needle) return [{ text, hit: false }];
  const parts: Array<{ text: string; hit: boolean }> = [];
  const lower = text.toLowerCase();
  let from = 0;
  for (let at = lower.indexOf(needle); at >= 0; at = lower.indexOf(needle, from)) {
    if (at > from) parts.push({ text: text.slice(from, at), hit: false });
    parts.push({ text: text.slice(at, at + needle.length), hit: true });
    from = at + needle.length;
  }
  if (from < text.length) parts.push({ text: text.slice(from), hit: false });
  return parts;
}

/** Share of the audience that has acknowledged, 0–1 (0 when the audience is empty). */
export function coverage(row: Pick<PolicyRow, "acknowledged_count" | "audience_count">): number {
  return row.audience_count > 0 ? Math.min(1, row.acknowledged_count / row.audience_count) : 0;
}
