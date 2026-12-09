/**
 * Server start-up hook (Next.js instrumentation). Refuses to serve in production when DATABASE_URL connects as a role
 * that bypasses row-level security (superuser, BYPASSRLS or not in app_runtime). See src/lib/db/runtime-role.ts.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { databaseConfigured, inspectRuntimeRole } = await import("@/lib/db");
  if (!databaseConfigured) return;
  const { assertRuntimeRole } = await import("@/lib/db/runtime-role");
  const problems = await assertRuntimeRole(inspectRuntimeRole);
  if (problems.length > 0) {
    console.warn(JSON.stringify({ event: "runtime_role_bypasses_rls", problems }));
  }
}
