import { Pool } from "pg";

/**
 * Control-plane connection for platform-operator work (company provisioning, master data, demo data, knowledge sync)
 * that spans tenants. It is a separate pool so its size and credentials are independent of the request pool.
 *
 * - `PLATFORM_DATABASE_URL` (server-only) when set; otherwise `DATABASE_URL` (the app_runtime login role).
 * - Never `MIGRATION_DATABASE_URL`: owner/BYPASSRLS credentials are for migrations and CLI tooling only.
 * Cross-tenant reach comes from the transaction-local `app.platform_admin` GUC, which RLS policies honour through
 * `app.is_platform_admin()`; callers set it only after `requirePlatformAdmin` has authorised the principal.
 */
export const PLATFORM_DATABASE_URL_ENV = "PLATFORM_DATABASE_URL";

export function controlPlaneConnectionString(environment: Record<string, string | undefined> = process.env): string | undefined {
  return environment[PLATFORM_DATABASE_URL_ENV]?.trim() || environment.DATABASE_URL?.trim() || undefined;
}

const globalForControlPlane = globalThis as unknown as { _controlPlanePool?: Pool };

/** Shared control-plane pool, or null when no database is configured (callers answer 503). */
export function controlPlanePool(): Pool | null {
  const url = controlPlaneConnectionString();
  if (!url) return null;
  globalForControlPlane._controlPlanePool ??= new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 10000 });
  return globalForControlPlane._controlPlanePool;
}
