import "server-only";

import { createHash } from "node:crypto";
import { permissionSet } from "@/server/identity/full-access";
import type { Access } from "@/server/platform/access";
import { HttpError, parsePagination } from "@/server/platform/http";
import { minorToMajor } from "@/lib/travel-expense/money";
import { parsePolicy, receiptLimits, type TravelExpensePolicy } from "@/lib/travel-expense/policy";
import { CLAIM_CATEGORIES, DESK_VIEWS, TRAVEL_REQUEST_TYPES, TRAVEL_TRANSPORT_MODES, type DeskView } from "@/lib/travel-expense/schema";
import { CLAIM_STATUSES, DESK_RESOURCE, TRAVEL_STATUSES, type DeskKind } from "@/lib/travel-expense/workflow";
import type { ClaimView, DeskContextView, TravelView } from "@/lib/travel-expense/views";
import { claimTotals, toClaimView, toTravelView } from "./mappers";
import * as repository from "./repository";
import { csvRow, deskCapabilities, type DeskActor, type DeskCapabilities } from "./rules";

/**
 * Travel & expense desk — queries. Every read resolves the caller's capabilities from the session's permissions
 * (never from the request), scopes rows in SQL (own / direct reports / tenant-wide) and narrows each row to the
 * actions this caller may take next. Writes live in `./commands`.
 */

export type DeskCaller = { actor: DeskActor; caps: DeskCapabilities; policy: TravelExpensePolicy | null; tenantCurrency: string | null };

export async function callerOf(access: Access): Promise<DeskCaller> {
  const has = permissionSet(access.context.permissions);
  const caps = deskCapabilities((permission) => has.has(permission));
  if (!caps.readAll && !caps.readTeam && !caps.readSelf) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This action is not permitted for the current role." });
  const settings = await repository.loadSettings(access);
  return { actor: { membershipId: access.context.membershipId, employeeId: access.context.employeeId ?? null }, caps, policy: parsePolicy(settings.policy), tenantCurrency: settings.tenantCurrency };
}

export async function deskContext(access: Access): Promise<DeskContextView> {
  const caller = await callerOf(access);
  const employee = caller.actor.employeeId ? await repository.findEmployee(access, caller.actor.employeeId) : null;
  const policy = caller.policy;
  return {
    employee: employee ? { id: employee.id, code: employee.employee_code, name: employee.name } : null,
    currency: employee?.currency ?? caller.tenantCurrency,
    policy: {
      configured: policy !== null, currency: policy?.currency ?? null, limitEnforcement: policy?.limitEnforcement ?? null,
      categoryLimitsMinor: policy?.categoryLimitsMinor ?? {}, receiptRequiredAboveMinor: policy?.receiptRequiredAboveMinor ?? null,
      advanceMaxPercent: policy?.advanceMaxPercent ?? null,
    },
    receipts: receiptLimits(policy),
    capabilities: {
      canFile: caller.actor.employeeId !== null && (caller.caps.writeSelf || caller.caps.writeAll),
      canFileOnBehalf: caller.caps.writeAll, canApproveTeam: caller.caps.approveTeam || caller.caps.approveAll,
      canApproveAll: caller.caps.approveAll, canReadAll: caller.caps.readAll,
    },
    categories: [...CLAIM_CATEGORIES], requestTypes: [...TRAVEL_REQUEST_TYPES], transportModes: [...TRAVEL_TRANSPORT_MODES],
  };
}

function parseView(raw: string | null): DeskView {
  const view = raw ?? "mine";
  if (!(DESK_VIEWS as readonly string[]).includes(view)) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Unknown desk view.", details: [{ field: "view", issue: `Use one of ${DESK_VIEWS.join(", ")}.` }] });
  return view as DeskView;
}

function parseStatus(kind: DeskKind, raw: string | null): string | null {
  if (raw === null || raw === "") return null;
  const allowed: readonly string[] = kind === "travel" ? TRAVEL_STATUSES : CLAIM_STATUSES;
  if (!allowed.includes(raw)) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Unknown status filter.", details: [{ field: "status", issue: "Use a status of this register." }] });
  return raw;
}

function parseUuid(raw: string | null, field: string): string | null {
  if (raw === null || raw === "") return null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Invalid reference.", details: [{ field, issue: "Expected a UUID." }] });
  return raw;
}

/** The permission each view needs; refused before any row is read. */
function assertViewAllowed(view: DeskView, caller: DeskCaller): void {
  const { caps, actor } = caller;
  const allowed = view === "mine" ? actor.employeeId !== null && (caps.readSelf || caps.readAll)
    : view === "approvals" ? caps.approveTeam || caps.approveAll
      : caps.approveAll && caps.readAll;
  if (!allowed) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This register is not available to the current role." });
}

export type DeskPage<T> = { items: T[]; nextCursor: string | null; meta: Record<string, unknown> };

async function readRows(access: Access, kind: DeskKind, params: URLSearchParams, caller: DeskCaller) {
  const view = parseView(params.get("view"));
  assertViewAllowed(view, caller);
  const { page, pageSize } = parsePagination(params);
  const rows = await repository.listRecords(access, {
    resource: DESK_RESOURCE[kind], view, employeeId: caller.actor.employeeId, approveAll: caller.caps.approveAll,
    status: parseStatus(kind, params.get("status")), parentId: parseUuid(params.get("travelId"), "travelId"),
    limit: pageSize, offset: (page - 1) * pageSize,
  });
  const nextCursor = rows.length > pageSize ? Buffer.from(JSON.stringify({ page: page + 1 })).toString("base64url") : null;
  return { view, rows: rows.slice(0, pageSize), nextCursor };
}

export async function listTravel(access: Access, params: URLSearchParams): Promise<DeskPage<TravelView>> {
  const caller = await callerOf(access);
  const { view, rows, nextCursor } = await readRows(access, "travel", params, caller);
  const claims = await repository.linkedClaims(access, rows.map((row) => row.id));
  const items = rows.map((row) => toTravelView(row, claimTotals(claims.filter((claim) => claim.parent_id === row.id)), caller.actor, caller.caps));
  // The approval queue shows only what this caller can decide now (the SQL scope is the coarse first cut).
  const visible = view === "approvals" ? items.filter((item) => item.availableActions.some((action) => action !== "submit" && action !== "cancel")) : items;
  return { items: visible, nextCursor, meta: { view } };
}

export async function listClaims(access: Access, params: URLSearchParams): Promise<DeskPage<ClaimView>> {
  const caller = await callerOf(access);
  const { view, rows, nextCursor } = await readRows(access, "claim", params, caller);
  const items = rows.map((row) => toClaimView(row, caller.policy, caller.actor, caller.caps));
  const visible = view === "approvals" ? items.filter((item) => item.availableActions.some((action) => action !== "submit" && action !== "cancel")) : items;
  return { items: visible, nextCursor, meta: { view } };
}

/** Rows written to one export; the export's final comment line says when this bound cut the register. */
export const EXPORT_LIMIT = 5000;

export const CLAIM_EXPORT_COLUMNS = [
  "claim_reference", "employee_code", "employee_name", "title", "status", "currency", "claimed_amount", "passed_amount",
  "line_count", "over_limit_lines", "travel_reference", "payroll_period", "payment_reference", "manager_approved_at", "finance_approved_at", "created_at", "updated_at",
] as const;

/** Finance register as CSV (tenant-wide approvers only). Headers are stable machine keys; cells are injection-safe. */
export async function exportClaimsCsv(access: Access, params: URLSearchParams): Promise<{ fileName: string; body: string }> {
  const caller = await callerOf(access);
  assertViewAllowed("finance", caller);
  const from = params.get("from");
  const to = params.get("to");
  for (const [field, value] of [["from", from], ["to", to]] as const) {
    if (value && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new HttpError({ status: 400, code: "BAD_REQUEST", message: "Dates are YYYY-MM-DD.", details: [{ field, issue: "Expected YYYY-MM-DD." }] });
  }
  const rows = await repository.listForExport(access, { resource: "expenses", status: parseStatus("claim", params.get("status")), from, to, limit: EXPORT_LIMIT + 1 });
  const lines = [csvRow(CLAIM_EXPORT_COLUMNS)];
  for (const row of rows.slice(0, EXPORT_LIMIT)) {
    const claim = toClaimView(row, caller.policy, caller.actor, caller.caps);
    const currency = claim.currency ?? "";
    lines.push(csvRow([
      claim.id, claim.employee?.code ?? null, claim.employee?.name ?? null, claim.title, claim.status, currency,
      currency ? minorToMajor(claim.totalMinor, currency) : null,
      claim.approvedAmountMinor !== null && currency ? minorToMajor(claim.approvedAmountMinor, currency) : null,
      claim.lines.length, claim.lines.filter((line) => line.overLimit).length, claim.travelId,
      claim.payroll?.period ?? null, claim.payment?.reference ?? null, claim.approvals.manager?.at ?? null, claim.approvals.finance?.at ?? null,
      claim.createdAt, claim.updatedAt,
    ]));
  }
  if (rows.length > EXPORT_LIMIT) lines.push(`# truncated_at_rows,${EXPORT_LIMIT}`);
  const stamp = new Date().toISOString().slice(0, 10);
  return { fileName: `expense-claims-${stamp}.csv`, body: `${lines.join("\r\n")}\r\n` };
}

/** Request fingerprint for idempotency: the same key with a different request is a conflict, never a replay. */
export function fingerprintOf(parts: Record<string, unknown>): string {
  return createHash("sha256").update(JSON.stringify(parts)).digest("hex");
}
