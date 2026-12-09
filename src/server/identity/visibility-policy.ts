/**
 * Activity visibility (owner directive 2026-11-29; ADR NEW_0018 amendment "Activity visibility ladders"). Pure rules,
 * no I/O: src/server/identity/visibility.ts loads the tenant's graph inside tenantTx and applies them, and every
 * activity read then filters in SQL with `= any(visible ids)`.
 *
 * Permissions and visibility are separate concerns. Full access (src/server/identity/full-access.ts) grants every
 * permission; it does not lift the ladder: nobody sees the activity of anyone ranked above them.
 *
 * Tenant ladder (inside one tenant only):
 *   C0  tenant owner role                       sees every member of its tenant
 *   C1  super_admin / hr-admin / admin (org-wide) sees every member except C0
 *   C2  everyone else                            own department, own downward reporting subtree, C2 only
 * A C2 member holding an org-wide activity permission (ORG_WIDE_ACTIVITY_PERMISSIONS) sees every C2 member of the
 * companies in its scope, all departments, but still nobody at C1 or C0.
 * Companies: unless the caller holds the explicit group-wide grant (`tenant.manage`, resolved by
 * activeCompanyScope), only employees of the companies in its scope are visible; a sister company never is.
 * Platform actors (no membership in the tenant, or `platform.*` actions) are visible to C0 and C1 only, and only
 * for actions recorded in that tenant (NEW_TENANCY-RLS.md: impersonation and support are visible to the tenant).
 */

export const TENANT_LADDER = { owner: 0, admin: 1, member: 2 } as const;
export type TenantLadderLevel = (typeof TENANT_LADDER)[keyof typeof TENANT_LADDER];

/** Role codes per ladder rung, normalised (lower case, `-` → `_`). */
export const LADDER_ROLE_CODES: Readonly<{ owner: readonly string[]; admin: readonly string[] }> = {
  owner: ["owner"],
  admin: ["super_admin", "hr_admin", "admin"],
};

/**
 * Org-wide activity permissions from the permission catalogue: audit reading, group administration, membership
 * administration and writing employee records are organisation-wide duties by definition (auditor, HR manager,
 * payroll admin, finance approver hold at least one; manager and employee templates hold none).
 */
export const ORG_WIDE_ACTIVITY_PERMISSIONS: readonly string[] = ["audit.read", "tenant.manage", "membership.manage", "employee.write"];

/** Bound on the reporting chain walked for one caller (the walk is also cycle-safe). */
export const MAX_REPORTING_DEPTH = 64;

export const normaliseRoleCode = (code: string) => code.trim().toLowerCase().replace(/-/g, "_");

/** Highest rung (lowest number) any of these role codes reaches. */
export function tenantLadderLevel(roles: readonly string[]): TenantLadderLevel {
  const codes = roles.map(normaliseRoleCode);
  if (codes.some((code) => LADDER_ROLE_CODES.owner.includes(code))) return TENANT_LADDER.owner;
  if (codes.some((code) => LADDER_ROLE_CODES.admin.includes(code))) return TENANT_LADDER.admin;
  return TENANT_LADDER.member;
}

/**
 * True when the caller sees all departments. Checked against the plain permission list: a FullAccessPermissions list
 * answers `includes` with true, which is right, because only C0/C1 roles get one and they are org-wide anyway.
 */
export function hasOrgWideActivity(level: TenantLadderLevel, permissions: readonly string[]): boolean {
  return level <= TENANT_LADDER.admin || ORG_WIDE_ACTIVITY_PERMISSIONS.some((permission) => permissions.includes(permission));
}

/** One member or employee of the caller's tenant. A member without an employee record has `employeeId` null. */
export type VisibilityNode = {
  employeeId: string | null;
  userId: string | null;
  /** The member's membership in this tenant (approval tasks reference memberships). */
  membershipId?: string | null;
  managerEmployeeId: string | null;
  department: string | null;
  legalEntityId: string | null;
  level: TenantLadderLevel;
};

export type VisibilityCaller = {
  userId: string;
  employeeId: string | null;
  level: TenantLadderLevel;
  orgWide: boolean;
  /** Companies in scope: "ALL" with the group-wide grant, else the ids (an empty list = none). */
  companyIds: readonly string[] | "ALL";
};

export type VisibleSets = { employeeIds: string[]; userIds: string[]; seesPlatformActions: boolean };

const sameDepartment = (a: string | null, b: string | null) => a !== null && b !== null && a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Downward reporting subtree of `rootId`, staying inside the root's department (a department head sees its own
 * department's subtree only). Cycle-safe (visited set) and depth-bounded.
 */
export function departmentSubtree(nodes: readonly VisibilityNode[], rootId: string): Set<string> {
  const byManager = new Map<string, VisibilityNode[]>();
  let root: VisibilityNode | undefined;
  for (const node of nodes) {
    if (!node.employeeId) continue;
    if (node.employeeId === rootId) root = node;
    if (node.managerEmployeeId) byManager.set(node.managerEmployeeId, [...(byManager.get(node.managerEmployeeId) ?? []), node]);
  }
  const visited = new Set<string>([rootId]);
  if (!root) return visited;
  let frontier = [rootId];
  for (let depth = 0; depth < MAX_REPORTING_DEPTH && frontier.length > 0; depth += 1) {
    const next: string[] = [];
    for (const managerId of frontier) {
      for (const child of byManager.get(managerId) ?? []) {
        const id = child.employeeId;
        if (!id || visited.has(id) || !sameDepartment(child.department, root.department)) continue;
        visited.add(id);
        next.push(id);
      }
    }
    frontier = next;
  }
  return visited;
}

/** The members and employees whose activity the caller may see; the caller itself is always included. */
export function decideVisibility(caller: VisibilityCaller, nodes: readonly VisibilityNode[]): VisibleSets {
  const subtree = !caller.orgWide && caller.employeeId ? departmentSubtree(nodes, caller.employeeId) : new Set<string>();
  const companyOk = (node: VisibilityNode) => caller.companyIds === "ALL" || (node.legalEntityId !== null && caller.companyIds.includes(node.legalEntityId));
  const employeeIds = new Set<string>(caller.employeeId ? [caller.employeeId] : []);
  const userIds = new Set<string>([caller.userId]);
  for (const node of nodes) {
    const self = (node.userId !== null && node.userId === caller.userId) || (node.employeeId !== null && node.employeeId === caller.employeeId);
    if (self) {
      if (node.employeeId) employeeIds.add(node.employeeId);
      if (node.userId) userIds.add(node.userId);
      continue;
    }
    if (node.level < caller.level) continue; // never anyone ranked above the caller
    const visible = node.employeeId
      ? companyOk(node) && (caller.orgWide || subtree.has(node.employeeId))
      : caller.orgWide && caller.companyIds === "ALL"; // a member with no employee record has no department or company
    if (!visible) continue;
    if (node.employeeId) employeeIds.add(node.employeeId);
    if (node.userId) userIds.add(node.userId);
  }
  return { employeeIds: [...employeeIds], userIds: [...userIds], seesPlatformActions: caller.level <= TENANT_LADDER.admin };
}

/**
 * Approver naming (owner decision 2026-11-29). On an approval chain the viewer sees, an approver is named when the
 * viewer may see that member's activity anyway, or when the approver is within NAMED_APPROVER_LEVELS above the viewer
 * on the viewer's own reporting line (level 1 = direct manager, level 2 = that manager's manager). Anyone higher is
 * shown only as a step and a level ("Awaiting approval · level 3"), never by name.
 */
export const NAMED_APPROVER_LEVELS = 2;

/** Employees above `employeeId` on its reporting line, with their level (1 = direct manager). Cycle-safe, bounded. */
export function reportingLevelsAbove(nodes: readonly VisibilityNode[], employeeId: string): Map<string, number> {
  const managerOf = new Map<string, string | null>();
  for (const node of nodes) if (node.employeeId) managerOf.set(node.employeeId, node.managerEmployeeId);
  const levels = new Map<string, number>();
  let current = managerOf.get(employeeId) ?? null;
  for (let level = 1; current && level <= MAX_REPORTING_DEPTH && current !== employeeId && !levels.has(current); level += 1) {
    levels.set(current, level);
    current = managerOf.get(current) ?? null;
  }
  return levels;
}

export type ApproverNaming = {
  /** Users and memberships whose identity may be shown on an approval chain. */
  nameableUserIds: string[];
  nameableMembershipIds: string[];
  /** Level above the viewer on its reporting line, for every ancestor (named or not), keyed by membership / user. */
  levelByMembership: Readonly<Record<string, number>>;
  levelByUser: Readonly<Record<string, number>>;
};

export function decideApproverNaming(caller: Pick<VisibilityCaller, "employeeId" | "userId">, nodes: readonly VisibilityNode[], visible: Pick<VisibleSets, "userIds">): ApproverNaming {
  const levels = caller.employeeId ? reportingLevelsAbove(nodes, caller.employeeId) : new Map<string, number>();
  const users = new Set<string>([caller.userId, ...visible.userIds]);
  const levelByMembership: Record<string, number> = {};
  const levelByUser: Record<string, number> = {};
  for (const node of nodes) {
    const level = node.employeeId ? levels.get(node.employeeId) : undefined;
    if (level !== undefined) {
      if (node.membershipId) levelByMembership[node.membershipId] = level;
      if (node.userId) levelByUser[node.userId] = level;
      if (level <= NAMED_APPROVER_LEVELS && node.userId) users.add(node.userId);
    }
  }
  const memberships = nodes.flatMap((node) => (node.membershipId && node.userId && users.has(node.userId) ? [node.membershipId] : []));
  return { nameableUserIds: [...users], nameableMembershipIds: [...new Set(memberships)], levelByMembership, levelByUser };
}
