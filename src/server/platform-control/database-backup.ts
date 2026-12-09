import "server-only";

import { createHash } from "node:crypto";
import { z } from "zod";
import { sqlClient } from "@/lib/db";
import type { PlatformAdmin } from "@/server/platform-admin/access";
import { HttpError } from "@/server/platform/http";
import { verifyOperatorStepUp } from "./principal-mfa";
import { actorStatements } from "./role-grants";

/**
 * Database backup and restore for the break-glass supreme admin only (owner decision 2026-11-29), through the Neon API.
 * A backup is a child branch of the default branch (copy-on-write, no compute). Restore rewinds the default branch to
 * a backup and keeps the pre-restore state as another branch, so a restore is itself reversible.
 * Server-only configuration: NEON_API_KEY, NEON_PROJECT_ID (and optional NEON_API_BASE_URL). Never sent to a client.
 * Every action needs Idempotency-Key and writes a platform.audit_events row (visible to the supreme admin only: D7).
 * A restore additionally needs the backup's name typed back and a fresh authenticator code.
 */

export const NEON_DEFAULTS = { apiBaseUrl: "https://console.neon.tech/api/v2", backupPrefix: "backup-", preRestorePrefix: "pre-restore-", timeoutMs: 20_000 } as const;

export const createBackupSchema = z.object({ label: z.string().trim().regex(/^[a-z0-9-]{0,40}$/).optional() });
export const restoreBackupSchema = z.object({
  backupBranchId: z.string().trim().regex(/^br-[a-z0-9-]{3,80}$/),
  /** The backup's name, typed back by the operator. */
  confirm: z.string().trim().min(1).max(120),
  totp: z.string().trim().regex(/^\d{6}$/),
});

export type Backup = { id: string; name: string; createdAt: string; parentId: string | null };
type NeonBranch = { id: string; name: string; created_at: string; parent_id?: string | null; default?: boolean; primary?: boolean };

export type BackupDeps = {
  fetch: typeof fetch;
  env: NodeJS.ProcessEnv;
  now: () => Date;
  verifyStepUp: (admin: PlatformAdmin, code: string) => Promise<void>;
  priorFingerprint: (admin: PlatformAdmin, key: string) => Promise<string | null>;
  audit: (admin: PlatformAdmin, action: string, targetId: string, detail: Record<string, unknown>, key: string | null, fingerprint: string | null) => Promise<void>;
};

const defaultDeps: BackupDeps = {
  fetch: (input, init) => fetch(input, init),
  env: process.env,
  now: () => new Date(),
  verifyStepUp: verifyOperatorStepUp,
  priorFingerprint: async (admin, key) => {
    const results = (await sqlClient.transaction([...actorStatements(admin), sqlClient`select request_fingerprint from platform.prior_fingerprint(${key})`])) as [unknown, unknown, Array<{ request_fingerprint: string | null }>];
    return results[2][0] ? results[2][0].request_fingerprint ?? "" : null;
  },
  // The actor of the audit row is derived from the session proof inside platform.append_audit (migration 0057).
  audit: async (admin, action, targetId, detail, key, fingerprint) => {
    await sqlClient.transaction([
      ...actorStatements(admin),
      sqlClient`select platform.append_audit(${action}, 'database', ${targetId}, null, ${JSON.stringify(detail)}::jsonb, ${key}, ${fingerprint})`,
    ]);
  },
};

const fingerprintOf = (payload: unknown) => createHash("sha256").update(JSON.stringify(payload)).digest("hex");

/** Defence in depth: only the break-glass supreme admin, whatever the route checked. Others see "not found". */
function assertSupreme(admin: PlatformAdmin): void {
  if (admin.kind !== "platform_admin" || !admin.operatorId) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Not found." });
}

function neonConfig(env: NodeJS.ProcessEnv) {
  const apiKey = env.NEON_API_KEY?.trim();
  const projectId = env.NEON_PROJECT_ID?.trim();
  if (!apiKey || !projectId) throw new HttpError({ status: 503, code: "SERVICE_UNAVAILABLE", message: "Database backup is not configured." });
  return { apiKey, projectId, baseUrl: (env.NEON_API_BASE_URL?.trim() || NEON_DEFAULTS.apiBaseUrl).replace(/\/+$/, "") };
}

async function neon<T>(deps: BackupDeps, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const config = neonConfig(deps.env);
  const response = await deps.fetch(`${config.baseUrl}/projects/${encodeURIComponent(config.projectId)}${path}`, {
    method,
    headers: { authorization: `Bearer ${config.apiKey}`, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(NEON_DEFAULTS.timeoutMs),
    cache: "no-store",
  }).catch(() => null);
  if (!response) throw new HttpError({ status: 502, code: "UPSTREAM_UNAVAILABLE", message: "The database provider did not respond.", retryable: true });
  if (!response.ok) {
    // Status only; the provider's body may echo identifiers and is never logged or returned.
    console.warn(JSON.stringify({ event: "neon_api_error", status: response.status, path: path.split("/")[1] ?? "" }));
    throw new HttpError({ status: 502, code: "UPSTREAM_ERROR", message: "The database provider refused the request.", retryable: response.status >= 500 });
  }
  return (await response.json()) as T;
}

async function branches(deps: BackupDeps): Promise<NeonBranch[]> {
  return (await neon<{ branches: NeonBranch[] }>(deps, "GET", "/branches")).branches ?? [];
}

function defaultBranch(all: NeonBranch[]): NeonBranch {
  const found = all.find((branch) => branch.default === true) ?? all.find((branch) => branch.primary === true);
  if (!found) throw new HttpError({ status: 502, code: "UPSTREAM_ERROR", message: "The database provider returned no default branch." });
  return found;
}

const toBackup = (branch: NeonBranch): Backup => ({ id: branch.id, name: branch.name, createdAt: branch.created_at, parentId: branch.parent_id ?? null });

export async function listBackups(admin: PlatformAdmin, deps: BackupDeps = defaultDeps): Promise<Backup[]> {
  assertSupreme(admin);
  const all = await branches(deps);
  return all
    .filter((branch) => branch.name.startsWith(NEON_DEFAULTS.backupPrefix) || branch.name.startsWith(NEON_DEFAULTS.preRestorePrefix))
    .map(toBackup)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

const stamp = (date: Date) => date.toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-").toLowerCase();

async function replay(admin: PlatformAdmin, key: string, fingerprint: string, deps: BackupDeps): Promise<boolean> {
  const prior = await deps.priorFingerprint(admin, key);
  if (prior === null) return false;
  if (prior !== fingerprint) throw new HttpError({ status: 409, code: "IDEMPOTENCY_KEY_REUSED", message: "This Idempotency-Key was already used with a different payload." });
  return true;
}

const isUniqueViolation = (error: unknown) => {
  const candidate = error as { code?: string; cause?: { code?: string } };
  return candidate?.code === "23505" || candidate?.cause?.code === "23505";
};

async function claim(admin: PlatformAdmin, action: string, targetId: string, detail: Record<string, unknown>, key: string, fingerprint: string, deps: BackupDeps) {
  try {
    await deps.audit(admin, action, targetId, detail, key, fingerprint);
  } catch (error) {
    if (isUniqueViolation(error)) throw new HttpError({ status: 409, code: "IDEMPOTENCY_IN_PROGRESS", message: "This request is already being processed.", retryable: true });
    throw error;
  }
}

export async function createBackup(admin: PlatformAdmin, input: z.infer<typeof createBackupSchema>, key: string, deps: BackupDeps = defaultDeps) {
  assertSupreme(admin);
  const fingerprint = fingerprintOf({ op: "backup", ...input });
  if (await replay(admin, key, fingerprint, deps)) return { replayed: true as const, backup: null };
  const parent = defaultBranch(await branches(deps));
  const name = `${NEON_DEFAULTS.backupPrefix}${stamp(deps.now())}${input.label ? `-${input.label}` : ""}`;
  // Claim the Idempotency-Key before the provider call: a concurrent duplicate fails on the unique key, never creates twice.
  await claim(admin, "platform.database_backup_requested", parent.id, { name, parentId: parent.id }, key, fingerprint, deps);
  const created = await neon<{ branch: NeonBranch }>(deps, "POST", "/branches", { branch: { parent_id: parent.id, name } });
  await deps.audit(admin, "platform.database_backup", created.branch.id, { name, parentId: parent.id }, null, null);
  return { replayed: false as const, backup: toBackup(created.branch) };
}

export async function restoreBackup(admin: PlatformAdmin, input: z.infer<typeof restoreBackupSchema>, key: string, deps: BackupDeps = defaultDeps) {
  assertSupreme(admin);
  const fingerprint = fingerprintOf({ op: "restore", backupBranchId: input.backupBranchId });
  if (await replay(admin, key, fingerprint, deps)) return { replayed: true as const, preservedAs: null, auditRecorded: true };
  const all = await branches(deps);
  const source = all.find((branch) => branch.id === input.backupBranchId);
  if (!source || !(source.name.startsWith(NEON_DEFAULTS.backupPrefix) || source.name.startsWith(NEON_DEFAULTS.preRestorePrefix))) {
    throw new HttpError({ status: 404, code: "NOT_FOUND", message: "Backup not found." });
  }
  if (input.confirm !== source.name) {
    throw new HttpError({ status: 422, code: "CONFIRMATION_MISMATCH", message: "Type the backup name exactly to confirm the restore." });
  }
  await deps.verifyStepUp(admin, input.totp);
  const target = defaultBranch(all);
  const preservedAs = `${NEON_DEFAULTS.preRestorePrefix}${stamp(deps.now())}`;
  const detail = { sourceBranchId: source.id, sourceName: source.name, preservedAs };
  // Intent row first, carrying the Idempotency-Key: a retry replays instead of restoring twice. It is kept in the
  // preserved pre-restore branch even though the restore rewinds this database.
  await claim(admin, "platform.database_restore_requested", target.id, detail, key, fingerprint, deps);
  await neon<unknown>(deps, "POST", `/branches/${encodeURIComponent(target.id)}/restore`, { source_branch_id: source.id, preserve_under_name: preservedAs });
  // Completion row (with the Idempotency-Key) in the restored timeline. The compute restarts during a restore, so a
  // failure here is reported to the caller, not hidden; the provider-side restore has already happened.
  const auditRecorded = await deps.audit(admin, "platform.database_restore", target.id, detail, key, fingerprint).then(() => true, (error: unknown) => {
    console.warn(JSON.stringify({ event: "database_restore_audit_failed", code: (error as { code?: string })?.code ?? "UNKNOWN" }));
    return false;
  });
  return { replayed: false as const, preservedAs, auditRecorded };
}
