import "server-only";

import { z } from "zod";
import { sqlClient } from "@/lib/db/index";
import { activityVisibility } from "@/server/identity/visibility";
import { enforce, tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import {
  CAREER_MOVEMENT_TYPES,
  addDays,
  deriveCareerMoves,
  nextStintRefusal,
  summarizeCareerMoves,
  type CareerMove,
  type CareerStint,
  type CareerSummary,
} from "@/server/modules/career-movements/career-lifecycle";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD.");
const optionalText = (max: number) => z.string().trim().max(max).optional().transform((value) => (value ? value : null));

export const careerMovementSchema = z.object({
  employeeId: z.guid(),
  movementType: z.enum(CAREER_MOVEMENT_TYPES.map((entry) => entry.value) as [string, ...string[]]),
  groupCompany: z.string().trim().min(2).max(160),
  legalEntityId: z.guid().optional(),
  industry: z.string().trim().min(2).max(120),
  plant: optionalText(160),
  location: optionalText(160),
  country: optionalText(80),
  department: optionalText(120),
  jobTitle: z.string().trim().min(2).max(160),
  grade: optionalText(40),
  effectiveFrom: isoDate,
  reason: optionalText(500),
});

export type CareerMovementInput = z.infer<typeof careerMovementSchema>;

type StintRow = {
  id: string;
  employee_id: string;
  movement_type: string;
  group_company: string;
  legal_entity_id: string | null;
  industry: string;
  plant: string | null;
  location: string | null;
  country: string | null;
  department: string | null;
  job_title: string;
  grade: string | null;
  effective_from: string;
  effective_to: string | null;
  reason: string | null;
  employee_code: string | null;
  first_name: string | null;
  last_name: string | null;
};

function isoDay(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value ?? "").slice(0, 10);
}

function toStint(row: StintRow): CareerStint {
  return {
    id: row.id,
    employeeId: row.employee_id,
    movementType: row.movement_type,
    groupCompany: row.group_company,
    legalEntityId: row.legal_entity_id,
    industry: row.industry,
    plant: row.plant,
    location: row.location,
    country: row.country,
    department: row.department,
    jobTitle: row.job_title,
    grade: row.grade,
    effectiveFrom: isoDay(row.effective_from),
    effectiveTo: row.effective_to === null ? null : isoDay(row.effective_to),
    reason: row.reason,
  };
}

/**
 * HR and administrators (employee.write) see every employee's lifecycle. Everyone
 * else sees their own and the people in their reporting line, walked at query
 * time so a manager change takes effect immediately.
 */
function seesWholeTenant(access: Access): boolean {
  return access.context.permissions.includes("employee.write");
}

export type CareerEmployee = {
  employeeId: string;
  employeeCode: string;
  name: string;
  moves: CareerMove[];
  current: CareerMove | null;
};

export type CareerRegister = {
  asOf: string;
  canWrite: boolean;
  scope: "tenant" | "reporting_line";
  summary: CareerSummary;
  employees: CareerEmployee[];
  /** Latest moves across the visible population, newest first. */
  recentMoves: Array<CareerMove & { employeeCode: string; employeeName: string }>;
  suggestions: { companies: string[]; industries: string[]; plants: string[]; locations: string[]; countries: string[] };
};

export async function listCareerMovements(access: Access, input: { employeeId?: string | null } = {}): Promise<CareerRegister> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  const asOf = new Date().toISOString().slice(0, 10);
  // Org-wide readers keep the whole register; the activity ladder, department and company scope apply to everyone.
  const tenantWide = seesWholeTenant(access);
  const visible = await activityVisibility(access, { orgWide: tenantWide });
  const employeeFilter = input.employeeId ?? null;
  const [rows] = await tenantTx(access, [
    sqlClient`
      select m.id, m.employee_id, m.movement_type, m.group_company, m.legal_entity_id, m.industry, m.plant,
             m.location, m.country, m.department, m.job_title, m.grade, m.effective_from, m.effective_to, m.reason,
             e.employee_code, e.first_name, e.last_name
      from employee_career_movements m
      join employees e on e.tenant_id = m.tenant_id and e.id = m.employee_id
      where m.tenant_id = ${access.tenantId}
        and (${employeeFilter}::uuid is null or m.employee_id = ${employeeFilter}::uuid)
        and m.employee_id = any(${visible.employeeIds}::uuid[])
      order by e.employee_code, m.effective_from
      limit 5000
    `,
  ]);
  const byEmployee = new Map<string, { code: string; name: string; stints: CareerStint[] }>();
  for (const row of rows as StintRow[]) {
    const entry = byEmployee.get(row.employee_id) ?? {
      code: row.employee_code ?? "",
      name: `${row.first_name ?? ""} ${row.last_name ?? ""}`.trim() || (row.employee_code ?? "Unnamed"),
      stints: [],
    };
    entry.stints.push(toStint(row));
    byEmployee.set(row.employee_id, entry);
  }
  const employees: CareerEmployee[] = [...byEmployee.entries()].map(([employeeId, entry]) => {
    const moves = deriveCareerMoves(entry.stints, asOf);
    return { employeeId, employeeCode: entry.code, name: entry.name, moves, current: moves.find((move) => move.current) ?? null };
  });
  const allMoves = employees.flatMap((employee) => employee.moves);
  const recentMoves = employees
    .flatMap((employee) => employee.moves.map((move) => ({ ...move, employeeCode: employee.employeeCode, employeeName: employee.name })))
    .sort((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom))
    .slice(0, 50);
  const distinct = (pick: (move: CareerMove) => string | null) =>
    [...new Set(allMoves.map((move) => (pick(move) ?? "").trim()).filter((value) => value.length > 0))].sort();
  return {
    asOf,
    canWrite: tenantWide,
    scope: tenantWide ? "tenant" : "reporting_line",
    summary: summarizeCareerMoves(allMoves, asOf),
    employees,
    recentMoves,
    suggestions: {
      companies: distinct((move) => move.groupCompany),
      industries: distinct((move) => move.industry),
      plants: distinct((move) => move.plant),
      locations: distinct((move) => move.location),
      countries: distinct((move) => move.country),
    },
  };
}

/**
 * Record the next stint. The employee's current stint is closed the day before the
 * new one starts, in the same transaction, so there is never a gap or an overlap.
 */
export async function recordCareerMovement(access: Access, input: CareerMovementInput, requestId: string) {
  enforce(access.context, "employee.write", { tenantId: access.tenantId });
  const [employeeRows, latestRows] = await tenantTx(access, [
    sqlClient`select id from employees where tenant_id = ${access.tenantId} and id = ${input.employeeId} limit 1`,
    sqlClient`
      select id, effective_from, effective_to from employee_career_movements
      where tenant_id = ${access.tenantId} and employee_id = ${input.employeeId}
      order by effective_from desc limit 1
    `,
  ]);
  if ((employeeRows as unknown[]).length === 0) {
    throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  }
  const latestRow = (latestRows as Array<{ id: string; effective_from: unknown; effective_to: unknown }>)[0];
  const latest = latestRow
    ? { id: latestRow.id, effectiveFrom: isoDay(latestRow.effective_from), effectiveTo: latestRow.effective_to === null ? null : isoDay(latestRow.effective_to) }
    : null;
  const refusal = nextStintRefusal(latest, input.effectiveFrom);
  if (refusal) {
    throw new HttpError({ status: 422, code: "POLICY_VIOLATION", message: refusal, details: [{ field: "effectiveFrom", issue: refusal }] });
  }
  if (input.legalEntityId) {
    const [entityRows] = await tenantTx(access, [
      sqlClient`select id from legal_entities where tenant_id = ${access.tenantId} and id = ${input.legalEntityId} limit 1`,
    ]);
    if ((entityRows as unknown[]).length === 0) {
      throw new HttpError({ status: 422, code: "BAD_REQUEST", message: "The linked legal entity does not exist in this workspace.", details: [{ field: "legalEntityId", issue: "Unknown legal entity." }] });
    }
  }
  const id = crypto.randomUUID();
  const closeOn = addDays(input.effectiveFrom, -1);
  const statements = [];
  if (latest && latest.effectiveTo === null) {
    statements.push(sqlClient`
      update employee_career_movements set effective_to = ${closeOn}, version = version + 1, updated_at = now()
      where tenant_id = ${access.tenantId} and id = ${latest.id}
    `);
  }
  statements.push(
    sqlClient`
      insert into employee_career_movements (id, tenant_id, employee_id, movement_type, group_company, legal_entity_id, industry,
        plant, location, country, department, job_title, grade, effective_from, reason, recorded_by_membership_id)
      values (${id}, ${access.tenantId}, ${input.employeeId}, ${input.movementType}, ${input.groupCompany}, ${input.legalEntityId ?? null},
        ${input.industry}, ${input.plant}, ${input.location}, ${input.country}, ${input.department}, ${input.jobTitle}, ${input.grade},
        ${input.effectiveFrom}, ${input.reason}, ${access.context.membershipId})
    `,
    sqlClient`
      insert into audit_events (tenant_id, actor_user_id, membership_id, action, entity_type, entity_id, reason, after, request_id)
      values (${access.tenantId}, ${access.context.actorUserId}, ${access.context.membershipId},
        'employee.career_movement', 'employee', ${input.employeeId},
        ${`Career movement recorded: ${input.movementType} to ${input.groupCompany}`},
        ${JSON.stringify({ stintId: id, ...input, closedStintId: latest && latest.effectiveTo === null ? latest.id : null })}::jsonb,
        ${uuidOrNull(requestId)}::uuid)
    `,
  );
  await tenantTx(access, statements);
  return { id, employeeId: input.employeeId, closedStintId: latest && latest.effectiveTo === null ? latest.id : null };
}
