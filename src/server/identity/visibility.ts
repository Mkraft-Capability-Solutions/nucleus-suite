import "server-only";

import { sqlClient } from "@/lib/db";
import { cached } from "@/server/identity/context-cache";
import { activeCompanyScope } from "@/server/organization/active-entity";
import { tenantTx, uuidOrNull, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import {
  decideApproverNaming,
  decideVisibility,
  hasOrgWideActivity,
  LADDER_ROLE_CODES,
  tenantLadderLevel,
  TENANT_LADDER,
  type ApproverNaming,
  type TenantLadderLevel,
  type VisibilityNode,
  type VisibleSets,
} from "./visibility-policy";

/**
 * The single source of "whose activity may this caller see" (rules in ./visibility-policy.ts). Every id returned
 * belongs to the caller's tenant: the graph is read inside tenantTx with an explicit `tenant_id = access.tenantId`
 * filter as well as RLS, so a forged id in a request can never widen the set; consumers filter in SQL with
 * `= any(visible)` and keep their own `tenant_id` filter.
 */

export type ActivityVisibility = VisibleSets & {
  tenantId: string;
  level: TenantLadderLevel;
  orgWide: boolean;
  /** Who may be named on an approval chain the caller sees (visible members + up to two levels above it). */
  approvers: ApproverNaming;
};

export type VisibilityOptions = {
  /**
   * A domain that already grants organisation-wide reading on its own rules (e.g. tenant-wide attendance roles) sets
   * this, so no existing screen loses rows; the ladder and the company scope still apply.
   */
  orgWide?: boolean;
};

/** Upper bound on the graph read for one caller (members + employees of one tenant). */
const MAX_GRAPH_ROWS = 50_000;

type GraphRow = { employee_id: string | null; user_id: string | null; membership_id: string | null; manager_employee_id: string | null; department: string | null; legal_entity_id: string | null; level: number };

const memo = new WeakMap<Access, Map<string, Promise<ActivityVisibility>>>();

/**
 * The reporting graph is the same for every request a caller makes in a short window, and one landing fires several
 * attendance/people reads in parallel. Keyed by tenant + membership (the caller's own authorization scope, read under
 * the caller's own tenant transaction), single-flight, and kept GRAPH_TTL_MS; dropped with the tenant/user tags.
 */
const GRAPH_TTL_MS = 10_000;

function loadGraph(access: Access): Promise<VisibilityNode[]> {
  return cached(
    `visibility-graph:${access.tenantId}:${access.context.membershipId}:${access.context.actorUserId}`,
    [`tenant:${access.tenantId}`, `user:${access.context.actorUserId}`],
    () => loadGraphRows(access),
    GRAPH_TTL_MS,
  );
}

async function loadGraphRows(access: Access): Promise<VisibilityNode[]> {
  const [rows] = await tenantTx(access, [
    sqlClient`
      with member_level as (
        select m.user_id, m.employee_id, (array_agg(m.id::text order by m.created_at))[1] as membership_id,
          min(case
            when m.role = 'owner' or replace(lower(r.code), '-', '_') = any(${[...LADDER_ROLE_CODES.owner]}::text[]) then ${TENANT_LADDER.owner}::int
            when replace(lower(r.code), '-', '_') = any(${[...LADDER_ROLE_CODES.admin]}::text[]) then ${TENANT_LADDER.admin}::int
            else ${TENANT_LADDER.member}::int end) as level
        from memberships m
        left join membership_roles mr on mr.tenant_id = m.tenant_id and mr.membership_id = m.id
        left join roles r on r.tenant_id = mr.tenant_id and r.id = mr.role_id and r.status = 'active'
        where m.tenant_id = ${access.tenantId} and m.status = 'active'
        group by m.user_id, m.employee_id
      )
      select e.id as employee_id, ml.user_id, ml.membership_id, e.manager_employee_id, e.department, e.legal_entity_id,
        coalesce(ml.level, ${TENANT_LADDER.member}::int) as level
      from employees e
      left join member_level ml on ml.employee_id = e.id
      where e.tenant_id = ${access.tenantId}
      union all
      select null, ml.user_id, ml.membership_id, null, null, null, ml.level
      from member_level ml
      where ml.employee_id is null
         or not exists (select 1 from employees e where e.tenant_id = ${access.tenantId} and e.id = ml.employee_id)
      limit ${MAX_GRAPH_ROWS}
    `,
  ]);
  return (rows as GraphRow[]).map((row) => ({
    employeeId: row.employee_id,
    userId: row.user_id,
    membershipId: row.membership_id,
    managerEmployeeId: row.manager_employee_id,
    department: row.department,
    legalEntityId: row.legal_entity_id,
    level: (row.level <= TENANT_LADDER.owner ? TENANT_LADDER.owner : row.level === TENANT_LADDER.admin ? TENANT_LADDER.admin : TENANT_LADDER.member) as TenantLadderLevel,
  }));
}

/** Employees and members whose activity the caller may see. Memoised per request (per Access object). */
export async function activityVisibility(access: Access, options: VisibilityOptions = {}): Promise<ActivityVisibility> {
  const cacheKey = options.orgWide ? "org" : "default";
  const perAccess = memo.get(access) ?? new Map<string, Promise<ActivityVisibility>>();
  memo.set(access, perAccess);
  const cached = perAccess.get(cacheKey);
  if (cached) return cached;
  const pending = (async () => {
    const level = tenantLadderLevel(access.context.roles);
    const orgWide = options.orgWide === true || hasOrgWideActivity(level, access.context.permissions);
    const [nodes, scope] = await Promise.all([loadGraph(access), activeCompanyScope(access)]);
    const caller = { userId: access.context.actorUserId, employeeId: uuidOrNull(access.context.employeeId ?? null), level, orgWide, companyIds: scope.companyIds };
    const sets = decideVisibility(caller, nodes);
    return { ...sets, tenantId: access.tenantId, level, orgWide, approvers: decideApproverNaming(caller, nodes, sets) };
  })();
  perAccess.set(cacheKey, pending);
  pending.catch(() => perAccess.delete(cacheKey));
  return pending;
}

/** 404 (never 403: existence is not revealed) when this employee's activity is outside the caller's visibility. */
export async function assertEmployeeActivityVisible(access: Access, employeeId: string, options: VisibilityOptions = {}): Promise<ActivityVisibility> {
  const visibility = await activityVisibility(access, options);
  if (!visibility.employeeIds.includes(employeeId)) {
    throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  }
  return visibility;
}

/** Actor columns a record may carry; withheld (set to null) when the actor may not be named to the caller. */
export const ACTOR_USER_KEYS = ["created_by_user_id", "recorded_by_user_id", "updated_by_user_id", "approved_by_user_id", "actor_user_id"] as const;
export const ACTOR_MEMBERSHIP_KEYS = ["approved_by", "recorded_by_membership_id", "created_by_membership_id", "decided_by_membership_id", "approved_by_membership_id"] as const;

/** Withholds the identity of actors the caller may not see; the record's own facts stay. Pure: tested directly. */
export function redactActors<T extends Record<string, unknown>>(entry: T, visibleUsers: ReadonlySet<string>, visibleMemberships: ReadonlySet<string>): T {
  const copy: Record<string, unknown> = { ...entry };
  for (const key of ACTOR_USER_KEYS) if (typeof copy[key] === "string" && !visibleUsers.has(copy[key] as string)) copy[key] = null;
  for (const key of ACTOR_MEMBERSHIP_KEYS) if (typeof copy[key] === "string" && !visibleMemberships.has(copy[key] as string)) copy[key] = null;
  return copy as T;
}
