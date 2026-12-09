import { databaseConfigured, sqlClient } from "@/lib/db";

/** A role as stored in the database: its code and the name people see. */
export type RoleRef = { code: string; name: string };

/** The signed-in user's roles for display: primary role first, `label` is the primary role's stored name. */
export type RoleLabels = { roleLabel: string | null; roles: RoleRef[] };

/** Active platform grants of a user with the stored display name (falls back to the code only when the column is empty). */
export async function platformRoleRefs(userId: string): Promise<RoleRef[]> {
  if (!databaseConfigured) return [];
  try {
    // platform.active_role_of reads the stored display name (migration 0048/0055); app_runtime has no direct table access.
    const rows = (await sqlClient`select role_code as code, display_name as name from platform.active_role_of(${userId})`) as RoleRef[];
    return rows.map((row) => ({ code: row.code, name: row.name }));
  } catch {
    return [];
  }
}

/** Platform roles first (primary), then the membership's roles; duplicates by code removed. */
export function composeRoleLabels(platform: readonly RoleRef[], tenant: readonly RoleRef[] | undefined): RoleLabels {
  const seen = new Set<string>();
  const roles: RoleRef[] = [];
  for (const role of [...platform, ...[...(tenant ?? [])].sort((a, b) => a.name.localeCompare(b.name))]) {
    if (seen.has(role.code)) continue;
    seen.add(role.code);
    roles.push({ code: role.code, name: role.name });
  }
  return { roleLabel: roles[0]?.name ?? null, roles };
}
