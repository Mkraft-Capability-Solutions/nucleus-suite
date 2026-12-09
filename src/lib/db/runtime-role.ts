/**
 * Runtime database role guard (P0, ADR NEW_0012). The application must connect as a login role that is a member of
 * `app_runtime` and is neither superuser nor BYPASSRLS, otherwise row-level security is silently skipped.
 * Pure checks live here so they are unit-tested; `assertRuntimeRole` runs once at server start (src/instrumentation.ts).
 */

export const RUNTIME_GROUP_ROLE = "app_runtime";

/** One row describing the connected role. Never selects anything secret. */
export const RUNTIME_ROLE_QUERY = `
  select current_user::text as role_name, r.rolsuper as superuser, r.rolbypassrls as bypass_rls,
         pg_has_role(current_user, '${RUNTIME_GROUP_ROLE}', 'member') as runtime_member
  from pg_roles r where r.rolname = current_user`;

export type RuntimeRoleRow = {
  role_name: string;
  superuser: boolean;
  bypass_rls: boolean;
  runtime_member: boolean;
};

/** Problems with the connected role; empty when RLS is enforced for it. Messages name the role, never the URL. */
export function runtimeRoleProblems(row: RuntimeRoleRow | undefined): string[] {
  if (!row) return ["the connected database role could not be inspected"];
  const problems: string[] = [];
  if (row.superuser) problems.push(`role "${row.role_name}" is a superuser`);
  if (row.bypass_rls) problems.push(`role "${row.role_name}" has BYPASSRLS`);
  if (!row.runtime_member) problems.push(`role "${row.role_name}" is not a member of ${RUNTIME_GROUP_ROLE}`);
  return problems;
}

export class RuntimeRoleError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(
      `DATABASE_URL must connect as a login role in ${RUNTIME_GROUP_ROLE} (NOBYPASSRLS) so row-level security is enforced: ` +
        `${problems.join("; ")}. Owner credentials belong only in MIGRATION_DATABASE_URL. See docs/architecture/adr/NEW_0012-RLS-RUNTIME-ROLE.md.`,
    );
    this.name = "RuntimeRoleError";
  }
}

type Inspect = () => Promise<RuntimeRoleRow | undefined>;

/**
 * Fail fast in production (or any Vercel deployment) when the runtime connection would bypass RLS. Outside production the problems are returned
 * (the caller warns) so a developer on an owner-role local database is told, not blocked.
 */
export async function assertRuntimeRole(
  inspect: Inspect,
  environment: { NODE_ENV?: string; VERCEL_ENV?: string } = process.env,
): Promise<string[]> {
  const problems = runtimeRoleProblems(await inspect());
  // Any deployed environment (production build or any Vercel deployment, previews included) refuses to serve.
  const enforced = environment.NODE_ENV === "production" || Boolean(environment.VERCEL_ENV);
  if (problems.length > 0 && enforced) throw new RuntimeRoleError(problems);
  return problems;
}
