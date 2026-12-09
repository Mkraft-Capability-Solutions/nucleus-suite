/**
 * Scenario step: the register rows of the workbook that need data of their own (loans with guarantors, gate passes, overtime, comp-off,
 * leave requests with their approval levels). Workbook employee codes are archetypes; each resolves to the employee that mirrors that
 * archetype in the redistributed workforce. Ids derive from natural codes; a re-run updates in place and never duplicates.
 * Exit clearance, regularisations and the attendance/leave/payroll history come from the volume generator (not re-created here).
 */
import type { PoolClient } from "pg";
import { bump, idByCode, rowId, tx, upsertAttr, type Env } from "./db";
import { SOURCE_TAG, type Refs } from "./load-master";
import type { MasterData } from "./sheet-reader";

const s = (v: unknown): string => String(v ?? "");
const MINOR = 100;
const LOAN_STATUS: Readonly<Record<string, string>> = { active: "active", applied: "draft", closed: "closed", rejected: "rejected", approved: "active" };
const LEAVE_STATUS = (v: string): string => (/^(availed|approved)/i.test(v) ? "approved" : /^pending/i.test(v) ? "pending" : /^reject/i.test(v) ? "rejected" : /^cancel/i.test(v) ? "cancelled" : "approved");

/** Insert or update by id; counts inserted / updated rows. */
async function upsertById(db: PoolClient, env: Env, table: string, id: string, cols: Record<string, unknown>): Promise<void> {
  const names = Object.keys(cols);
  const values = names.map((n) => cols[n]);
  const exists = (await db.query(`select 1 from "${table}" where id = $1::uuid and tenant_id::text = $2`, [id, env.tenantId])).rowCount;
  if (exists) {
    const r = await db.query(`update "${table}" set ${names.map((n, i) => `"${n}" = $${3 + i}`).join(", ")}, updated_at = now() where id = $1::uuid and tenant_id::text = $2 and (${names.map((n, i) => `"${n}" is distinct from $${3 + i}`).join(" or ")})`, [id, env.tenantId, ...values]);
    bump(env, table, "updated", r.rowCount ?? 0);
  } else {
    const r = await db.query(`insert into "${table}" (id, tenant_id, ${names.map((n) => `"${n}"`).join(", ")}) values ($1::uuid, $2::uuid, ${names.map((_, i) => `$${3 + i}`).join(", ")}) on conflict do nothing`, [id, env.tenantId, ...values]);
    bump(env, table, "inserted", r.rowCount ?? 0);
  }
}

export async function loadScenarios(env: Env, data: MasterData, refs: Refs, owner: Map<string, string>): Promise<void> {
  const t = data.tabs;
  const emp = (code: unknown): string => { const id = owner.get(s(code)); if (!id) throw new Error(`No employee mirrors archetype ${s(code)}.`); return id; };
  const base = (code: string, name: string, extra: Record<string, unknown>): Record<string, unknown> => ({ code, name, title: name, status: "active", source: SOURCE_TAG, demo: false, ...extra });
  await tx(env, async (db) => {
    for (const l of t["21_loans"]!) {
      const code = s(l.code);
      const product = `LNP-${s(l.purpose).toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "")}`;
      const productId = await idByCode(db, env, "loan_products", product);
      const loanId = rowId(env, "loans", code);
      const status = LOAN_STATUS[s(l.status).toLowerCase()] ?? "draft";
      await upsertById(db, env, "loans", loanId, { employee_id: emp(l.employee), principal_minor: Math.round(Number(l.principal) * MINOR), outstanding_minor: Math.round(Number(l.outstanding ?? l.principal) * MINOR), currency: "INR", status, approved_at: status === "draft" || !l.sanctioned_on ? null : `${s(l.sanctioned_on)}T09:00:00Z` });
      const elId = await upsertAttr(db, env, "employee_loans", code, base(code, `Loan ${code}`, { purpose: l.purpose, tenure_months: l.tenure_months, instalment: l.instalment, sanctioned_on: l.sanctioned_on, loan_id: loanId, loan_status: status }), { employee_id: emp(l.employee), loan_product_id: productId });
      const guarantors = t["22_loan_guarantors"]!.filter((g) => g.loan === l.code);
      for (const [i, g] of guarantors.slice(0, 3).entries()) {
        await upsertById(db, env, "loan_guarantors", rowId(env, "loan_guarantors", `${code}:${s(g.guarantor)}`), { loan_id: loanId, employee_loan_id: elId, guarantor_employee_id: emp(g.guarantor), sequence: i + 1, status: g.released_on ? "released" : g.accepted_on ? "accepted" : "pending" });
      }
    }
    const gpPolicy = (await db.query<{ id: string }>(`select id::text from gate_pass_policies where tenant_id = $1::uuid order by created_at limit 1`, [env.tenantId])).rows[0]?.id;
    if (gpPolicy) for (const g of t["23_gate_passes"]!) {
      await upsertAttr(db, env, "gate_passes", s(g.code), base(s(g.code), `Gate pass ${s(g.code)}`, { date: g.date, from: g.from, to: g.to, minutes: g.minutes, type: g.type, reason: g.reason, workflow_status: s(g.status).toLowerCase() }), { employee_id: emp(g.employee), gate_pass_policy_id: gpPolicy });
    }
    const otPolicy = (await db.query<{ id: string }>(`select id::text from overtime_policies where tenant_id = $1::uuid order by created_at limit 1`, [env.tenantId])).rows[0]?.id;
    if (otPolicy) for (const o of t["24_overtime"]!) {
      const employeeId = emp(o.employee);
      const entry = (await db.query<{ id: string }>(`select id::text from attendance_entries where tenant_id = $1::uuid order by (employee_id = $2::uuid) desc, created_at limit 1`, [env.tenantId, employeeId])).rows[0]?.id;
      if (!entry) continue;
      await upsertAttr(db, env, "overtime_entries", s(o.code), base(s(o.code), `Overtime ${s(o.code)}`, { date: o.date, day_type: o.day_type, minutes: o.minutes, multiplier: o.multiplier, approved_on: o.approved_on }), { employee_id: employeeId, overtime_policy_id: otPolicy, attendance_entry_id: entry });
    }
    for (const c of t["25_compoff"]!) {
      await upsertAttr(db, env, "comp_off_grants", s(c.code), base(s(c.code), `Comp-off ${s(c.code)}`, { earned_on: c.earned_on, reason: c.reason, days: c.days, expires_on: c.expires_on, workflow_status: s(c.status).toLowerCase(), consumed_on: c.consumed_on }), { employee_id: emp(c.employee) });
    }
    const approver = (await db.query<{ user_id: string }>(`select user_id from memberships where tenant_id = $1::uuid and role = 'owner' and status = 'active' order by created_at limit 1`, [env.tenantId])).rows[0]?.user_id;
    for (const r of t["26_leave_requests"]!) {
      const code = s(r.code);
      const id = rowId(env, "leave_requests", code);
      const status = LEAVE_STATUS(s(r.status));
      await upsertById(db, env, "leave_requests", id, {
        employee_id: emp(r.employee), leave_type: s(r.leave_type), leave_type_id: refs.leaveType.get(s(r.leave_type)) ?? refs.leaveType.get(s(r.leave_type).split(/\s*\+\s*/)[0]!) ?? [...refs.leaveType.values()][0]!, starts_on: r.from, ends_on: r.to, requested_days: r.days_applied, status, reason: s(r.status),
        actual_return_date: r.days_availed !== null && Number(r.days_availed) < Number(r.days_applied) ? s(r.to) : null, attributes: JSON.stringify({ code, source: SOURCE_TAG, days_availed: r.days_availed }),
      });
      if (approver && status === "approved") for (const level of [1, 2, 3]) await upsertById(db, env, "leave_approvals", rowId(env, "leave_approvals", `${code}:${level}`), { leave_request_id: id, level: String(level), approver_user_id: approver, status: "approved", decided_at: `${s(r.from)}T09:00:00Z` });
    }
  });
}
