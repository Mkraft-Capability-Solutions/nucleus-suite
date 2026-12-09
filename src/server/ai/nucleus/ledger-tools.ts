import "server-only";

import { z } from "zod";
import { sqlClient } from "@/lib/db";
import { authorize } from "@/server/identity/authorization";
import { tenantTx, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { listLeaveRequests } from "@/server/leave/service";
import { listLoans } from "@/server/loans/service";
import { listPayslips } from "@/server/payroll/payslips";
import { missingText } from "@/lib/display/missing";

/**
 * Assistant read tools for ledgers: leave requests, company loans and payslips. Every tool runs
 * under the caller's own Access through the module services, so RBAC and tenant scope are exactly
 * the screens': tenant-wide reads need the module's read permission; without it the caller sees
 * only their own records (and asking for someone else's is refused, never silently widened).
 *
 * Results are chat tables: { table: { title, columns, rows, total, shown, origin } }.
 */

export const LEDGER_TOOLS = ["leave_history", "loan_ledger", "payslip_list"] as const;
export type LedgerTool = (typeof LEDGER_TOOLS)[number];
export const isLedgerTool = (name: string): name is LedgerTool => (LEDGER_TOOLS as readonly string[]).includes(name);

/** `labelKey` / `titleKey` name a key in the `assistant` locale namespace; the English text is the fallback. */
export type ChatColumn = { key: string; label: string; labelKey?: string; kind?: "text" | "money" | "date" | "number" | "status" };
export type ChatTable = { title: string; titleKey?: string; columns: ChatColumn[]; rows: Array<Record<string, unknown>>; total: number; shown: number; origin: string; currency?: string };

const args = z.object({ employeeId: z.guid().optional(), status: z.string().trim().max(40).optional(), period: z.string().regex(/^\d{4}-\d{2}$/).optional(), limit: z.number().int().min(1).max(50).optional() });
const LIMIT = 20;

function can(access: Access, permission: string): boolean {
  return authorize(access.context, { action: permission, resource: { tenantId: access.tenantId } }).allowed;
}

/** Tenant-wide read when permitted; otherwise only the caller's own employee record. */
function scopeFor(access: Access, permission: string, requested: string | undefined): { employeeId: string | null; selfOnly: boolean } {
  if (can(access, permission)) return { employeeId: requested ?? null, selfOnly: false };
  const own = access.context.employeeId ?? null;
  if (!own) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This account has no employee record and may not read other people's records." });
  if (requested && requested !== own) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "You may only read your own records." });
  return { employeeId: own, selfOnly: true };
}

async function employeeNames(access: Access, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const [rows] = await tenantTx(access, [
    sqlClient`select id::text as id, employee_code, first_name || ' ' || last_name as name from employees where tenant_id = ${access.tenantId} and id = any(${ids}::uuid[])`,
  ]);
  return new Map((rows as Array<{ id: string; employee_code: string; name: string }>).map((r) => [r.id, `${r.name} (${r.employee_code})`]));
}

async function leaveHistory(access: Access, input: z.infer<typeof args>): Promise<{ table: ChatTable }> {
  const limit = input.limit ?? LIMIT;
  const scope = scopeFor(access, "leave.read", input.employeeId);
  let items: Array<{ id: string; employee_id: string; leave_type: string; starts_on: string; ends_on: string; requested_days: number; status: string; reason: string | null }>;
  let total: number;
  if (scope.selfOnly) {
    const [countRows, rows] = await tenantTx(access, [
      sqlClient`select count(*)::int as total from leave_requests where tenant_id = ${access.tenantId} and employee_id = ${scope.employeeId}::uuid and (${input.status ?? null}::text is null or status = ${input.status ?? null})`,
      sqlClient`select id::text as id, employee_id::text as employee_id, leave_type, starts_on::text as starts_on, ends_on::text as ends_on, requested_days::float as requested_days, status, reason
                  from leave_requests where tenant_id = ${access.tenantId} and employee_id = ${scope.employeeId}::uuid and (${input.status ?? null}::text is null or status = ${input.status ?? null})
                  order by starts_on desc limit ${limit}`,
    ]);
    items = rows as typeof items;
    total = (countRows as Array<{ total: number }>)[0]?.total ?? 0;
  } else {
    const result = await listLeaveRequests(access, { employeeId: scope.employeeId, status: input.status ?? null, page: 1, pageSize: limit });
    items = result.items as typeof items;
    total = result.total;
  }
  const names = await employeeNames(access, [...new Set(items.map((i) => i.employee_id))]);
  return {
    table: {
      title: "Leave requests",
      columns: [
        { key: "employee", label: "Employee" }, { key: "type", label: "Type" }, { key: "from", label: "From", kind: "date" },
        { key: "to", label: "To", kind: "date" }, { key: "days", label: "Days", kind: "number" }, { key: "status", label: "Status", kind: "status" },
      ],
      rows: items.map((i) => ({ employee: names.get(i.employee_id) ?? missingText(), type: i.leave_type, from: i.starts_on, to: i.ends_on, days: i.requested_days, status: i.status })),
      total, shown: items.length,
      origin: scope.selfOnly ? "Your own leave requests (leave_requests)" : "Leave requests in this organisation (leave_requests)",
    },
  };
}

async function loanLedger(access: Access, input: z.infer<typeof args>): Promise<{ table: ChatTable }> {
  const limit = input.limit ?? LIMIT;
  const scope = scopeFor(access, "payroll.read", input.employeeId);
  let items: Array<{ id: string; employee_id: string; principal_minor: number; outstanding_minor: number; status: string; purpose: string | null }>;
  let total: number;
  if (scope.selfOnly) {
    const [countRows, rows] = await tenantTx(access, [
      sqlClient`select count(*)::int as total from employee_loans where tenant_id = ${access.tenantId} and employee_id = ${scope.employeeId}::uuid`,
      sqlClient`select id::text as id, employee_id::text as employee_id, attributes from employee_loans where tenant_id = ${access.tenantId} and employee_id = ${scope.employeeId}::uuid order by created_at desc limit ${limit}`,
    ]);
    items = (rows as Array<{ id: string; employee_id: string; attributes: Record<string, unknown> }>).map((r) => ({
      id: r.id, employee_id: r.employee_id, principal_minor: Number(r.attributes.principal_minor ?? 0), outstanding_minor: Number(r.attributes.outstanding_minor ?? 0),
      status: String(r.attributes.status ?? "submitted"), purpose: typeof r.attributes.purpose === "string" ? r.attributes.purpose : null,
    }));
    total = (countRows as Array<{ total: number }>)[0]?.total ?? 0;
  } else {
    const result = await listLoans(access, { employeeId: scope.employeeId, status: input.status ?? null, page: 1, pageSize: limit });
    items = result.items;
    total = result.total;
  }
  const names = await employeeNames(access, [...new Set(items.map((i) => i.employee_id))]);
  return {
    table: {
      title: "Company loans",
      columns: [
        { key: "loan", label: "Loan" }, { key: "borrower", label: "Borrower" }, { key: "principal", label: "Principal", kind: "money" },
        { key: "outstanding", label: "Outstanding", kind: "money" }, { key: "status", label: "Status", kind: "status" }, { key: "purpose", label: "Purpose" },
      ],
      rows: items.map((i) => ({ loan: `LN-${i.id.slice(0, 6).toUpperCase()}`, borrower: names.get(i.employee_id) ?? missingText(), principal: i.principal_minor, outstanding: i.outstanding_minor, status: i.status, purpose: i.purpose ?? missingText() })),
      total, shown: items.length, currency: "INR",
      origin: scope.selfOnly ? "Your own loans (employee_loans)" : "Company loan ledger (employee_loans)",
    },
  };
}

async function payslipList(access: Access, input: z.infer<typeof args>): Promise<{ table: ChatTable }> {
  const limit = input.limit ?? LIMIT;
  // listPayslips applies its own scope: payroll.read sees everyone, others only their own payslips.
  const result = await listPayslips(access, { employeeId: input.employeeId ?? null, period: input.period ?? null, page: 1, pageSize: limit });
  return {
    table: {
      title: "Payslips",
      columns: [
        { key: "payslip", label: "Payslip" }, { key: "employee", label: "Employee" }, { key: "period", label: "Period" },
        { key: "gross", label: "Gross", kind: "money" }, { key: "deductions", label: "Deductions", kind: "money" }, { key: "net", label: "Net pay", kind: "money" }, { key: "state", label: "State", kind: "status" },
      ],
      rows: result.items.map((p) => ({ payslip: p.displayCode, employee: `${p.employeeName} (${p.employeeCode})`, period: p.periodLabel, gross: p.grossMinor, deductions: p.deductionsMinor, net: p.netMinor, state: p.state })),
      total: result.total, shown: result.items.length, currency: result.items[0]?.currency ?? "INR",
      origin: result.scope === "self" ? "Your own payslips (payslips)" : "Payslips in this organisation (payslips)",
    },
  };
}

export async function runLedgerTool(access: Access, tool: LedgerTool, raw: unknown) {
  const input = args.parse(raw ?? {});
  switch (tool) {
    case "leave_history": return leaveHistory(access, input);
    case "loan_ledger": return loanLedger(access, input);
    case "payslip_list": return payslipList(access, input);
  }
}
