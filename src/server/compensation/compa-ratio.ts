import "server-only";

import { sqlClient } from "@/lib/db";
import { canSeeCompensation } from "@/server/organization/service";
import { enforce, tenantTx, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import type { CompaPoint } from "@/lib/cockpits/people-command-centre-types";

/**
 * Compa-ratio read: each active employee's monthly basic pay against the midpoint of the compensation band of
 * the grade on their current assignment, joined to their latest performance rating.
 *
 * Pay is sensitive, so the read requires the same field-level compensation grant that unmasks salaries in the
 * employee directory; a caller without it gets 403 and the console shows the reason instead of a figure.
 */

export type CompaRow = { department: string; basicMinor: number; midMinor: number; rating: number | null };

/** Band midpoint from an explicit `mid_minor`, else the centre of min/max; null when the band is unusable. */
export function bandMidpoint(attributes: { mid_minor?: unknown; min_minor?: unknown; max_minor?: unknown }): number | null {
  const mid = Number(attributes.mid_minor);
  if (Number.isFinite(mid) && mid > 0) return mid;
  const min = Number(attributes.min_minor);
  const max = Number(attributes.max_minor);
  if (Number.isFinite(min) && Number.isFinite(max) && min > 0 && max >= min) return (min + max) / 2;
  return null;
}

const round1 = (value: number) => Math.round(value * 10) / 10;

/**
 * Average compa-ratio (percent) across employees, and one point per department that has at least one rated
 * employee: mean compa-ratio against mean rating. Returns null average for an empty input, never 0.
 */
export function summariseCompa(rows: readonly CompaRow[]): { averagePercent: number | null; employees: number; points: CompaPoint[] } {
  const valid = rows.filter((row) => row.midMinor > 0 && row.basicMinor > 0);
  if (valid.length === 0) return { averagePercent: null, employees: 0, points: [] };
  const percent = (row: CompaRow) => (row.basicMinor / row.midMinor) * 100;
  const averagePercent = round1(valid.reduce((sum, row) => sum + percent(row), 0) / valid.length);
  const groups = new Map<string, { compa: number; rating: number; rated: number; employees: number }>();
  for (const row of valid) {
    const key = row.department || "Unassigned";
    const group = groups.get(key) ?? { compa: 0, rating: 0, rated: 0, employees: 0 };
    group.compa += percent(row);
    group.employees += 1;
    if (row.rating !== null && Number.isFinite(row.rating)) { group.rating += row.rating; group.rated += 1; }
    groups.set(key, group);
  }
  const points = [...groups.entries()]
    .filter(([, group]) => group.rated > 0)
    .map(([department, group]) => ({ department, compaPercent: round1(group.compa / group.employees), rating: round1(group.rating / group.rated), employees: group.employees }))
    .sort((a, b) => a.department.localeCompare(b.department));
  return { averagePercent, employees: valid.length, points };
}

export async function listCompaRows(access: Access): Promise<CompaRow[]> {
  enforce(access.context, "employee.read", { tenantId: access.tenantId });
  if (!canSeeCompensation(access)) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "Compensation figures are not visible to your role." });
  }
  const [result] = await tenantTx(access, [
    sqlClient`
      select coalesce(dep.attributes->>'name', e.department) as department,
             e.basic_salary_minor::float8 as basic_minor,
             band.attributes as band,
             (rp.attributes->>'final_rating')::float8 as rating
        from employees e
        join lateral (
          select ea.grade_id from employments em
            join employee_assignments ea on ea.tenant_id = em.tenant_id and ea.employment_id = em.id
           where em.tenant_id = e.tenant_id and em.employee_id = e.id
           order by ea.created_at desc limit 1
        ) cur on true
        join lateral (
          select cb.attributes from compensation_bands cb
           where cb.tenant_id = e.tenant_id and cb.grade_id = cur.grade_id
           order by cb.updated_at desc limit 1
        ) band on true
        left join departments dep on dep.tenant_id = e.tenant_id and dep.attributes->>'code' = e.department
        left join lateral (
          select r.attributes from review_participants r
           where r.tenant_id = e.tenant_id and r.employee_id = e.id and r.attributes ? 'final_rating'
           order by r.updated_at desc limit 1
        ) rp on true
       where e.tenant_id = ${access.tenantId} and coalesce(e.status, 'active') in ('active', 'on_leave')
         and e.basic_salary_minor is not null
    `,
  ]);
  return (result as Array<{ department: string | null; basic_minor: number; band: Record<string, unknown>; rating: number | null }>).flatMap((row) => {
    const mid = bandMidpoint(row.band ?? {});
    return mid === null ? [] : [{ department: row.department ?? "", basicMinor: Number(row.basic_minor), midMinor: mid, rating: row.rating === null ? null : Number(row.rating) }];
  });
}
