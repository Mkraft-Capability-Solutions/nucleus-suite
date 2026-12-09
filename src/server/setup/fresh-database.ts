/** Pure helpers for `npm run db:fresh` (fresh Postgres bootstrap): target guard, role/URL builders, plan and verification rules. */
import { randomBytes } from "node:crypto";

/** Region of the retired shared database; the fresh setup must never run against it. */
export const FORBIDDEN_REGION = "us-east-2";
export const APP_LOGIN_ROLE = "nucleus_app";
export const SUPERADMIN_PASSWORD_MIN = 16;
export const REQUIRED_ENV = ["MIGRATION_DATABASE_URL", "MIGRATION_DATABASE_DRIVER", "DATABASE_URL"] as const;
/** Extensions the owner role tries to create; `required` ones abort the run when unavailable. */
export const EXTENSIONS: ReadonlyArray<{ name: string; required: boolean }> = [
  { name: "btree_gist", required: true },
  { name: "pgcrypto", required: true },
  { name: "pg_trgm", required: false },
  { name: "vector", required: false },
];

export type FreshTarget = { host: string; region: string; database: string; user: string };

/** AWS region embedded in a Neon-style host (`ep-x.ap-southeast-1.aws.neon.tech`), or "" when the host has none. */
export function regionOf(host: string): string {
  return /\.([a-z]{2}(?:-[a-z]+)+-\d)\./.exec(host)?.[1] ?? "";
}

export function describeFresh(url: string): FreshTarget {
  const u = new URL(url);
  return { host: u.hostname, region: regionOf(u.hostname), database: decodeURIComponent(u.pathname.replace(/^\//, "")) || "postgres", user: decodeURIComponent(u.username) };
}

export function guardFreshTarget(target: FreshTarget): { ok: true } | { ok: false; reason: string } {
  if (target.region === FORBIDDEN_REGION) return { ok: false, reason: `Refusing to run: host region ${FORBIDDEN_REGION} is the old shared database.` };
  return { ok: true };
}

export function missingEnv(env: Readonly<Record<string, string | undefined>>): string[] {
  return REQUIRED_ENV.filter((name) => !env[name]);
}

export const generatePassword = (): string => randomBytes(32).toString("base64url");

/** Neon pooled hostname: `ep-x.region...` becomes `ep-x-pooler.region...`; other hosts are unchanged. */
export function pooledHost(host: string): string {
  const m = /^(ep-[^.]+)(\..+)$/.exec(host);
  return m && !m[1]!.endsWith("-pooler") ? `${m[1]}-pooler${m[2]}` : host;
}

/** Connection URL for the app login role: same database and options as the owner URL, pooled host when `pooled`. */
export function buildAppUrl(ownerUrl: string, user: string, password: string, pooled: boolean): string {
  const u = new URL(ownerUrl);
  u.username = user;
  u.password = password;
  if (pooled) u.hostname = pooledHost(u.hostname);
  return u.toString();
}

export function envLine(name: string, value: string): string {
  return `${name}=${value}\n`;
}

export function superadminPasswordProblem(password: string): string | null {
  return password.length >= SUPERADMIN_PASSWORD_MIN ? null : `Password must be at least ${SUPERADMIN_PASSWORD_MIN} characters.`;
}

export type FreshFlags = { dryRun: boolean; allowNonEmpty: boolean; skipSuperadmin: boolean };
export type FreshState = { userTables: number; appRoleSeparate: boolean; copyPlatformAdmin: boolean };
export type FreshStep = { id: string; run: boolean; detail: string };

/** Ordered plan; every step is idempotent, so `run` only reflects what the state requires. */
export function planFresh(state: FreshState, flags: FreshFlags): FreshStep[] {
  const nonEmpty = state.userTables > 0;
  return [
    { id: "preflight", run: true, detail: nonEmpty && !flags.allowNonEmpty ? `blocked: ${state.userTables} table(s) already exist` : "connectivity, version, empty database, extensions" },
    { id: "schema", run: true, detail: "replay every migration through the standard migrator" },
    { id: "roles", run: !state.appRoleSeparate, detail: state.appRoleSeparate ? "skipped: DATABASE_URL already uses a non-owner role" : `create login role ${APP_LOGIN_ROLE} in app_runtime; write .env.local.generated` },
    { id: "reference", run: true, detail: "global master data, system enums, UI configuration" },
    { id: "superadmin", run: !flags.skipSuperadmin, detail: "application user with the super_admin platform role" },
    { id: "platform_admin", run: state.copyPlatformAdmin, detail: state.copyPlatformAdmin ? "copy platform.operators row from the old database" : "not copied: run npx tsx scripts/admin/set-platform-admin.ts afterwards" },
    { id: "knowledge", run: true, detail: "assistant knowledge base: platform rows; keyword-only without a Gemini key, skipped without pgvector" },
    { id: "verify", run: true, detail: "reference counts, RLS flags, tenant isolation probe, db:doctor" },
  ];
}

export function preflightProblems(input: { missing: string[]; target: FreshTarget; userTables: number; allowNonEmpty: boolean; pgMajor: number; missingExtensions: string[] }): string[] {
  const problems: string[] = [];
  if (input.missing.length) problems.push(`Missing environment variables: ${input.missing.join(", ")}.`);
  const guard = guardFreshTarget(input.target);
  if (guard.ok === false) problems.push(guard.reason);
  if (input.userTables > 0 && !input.allowNonEmpty) problems.push(`Database is not empty (${input.userTables} tables). Use an empty database or --allow-nonempty.`);
  if (input.pgMajor < 15) problems.push(`PostgreSQL ${input.pgMajor} is too old (15+ required).`);
  if (input.missingExtensions.length) problems.push(`Required extension(s) unavailable: ${input.missingExtensions.join(", ")}.`);
  return problems;
}

/** Reference tables that must hold rows after setup. */
export const REFERENCE_TABLES = ["countries", "currencies", "jurisdictions", "permissions", "statutory_rule_packs", "statutory_forms", "integration_catalog", "system_enums", "configuration_definitions", "system_configuration_values"] as const;

export function emptyReferenceTables(counts: Readonly<Record<string, number>>): string[] {
  return REFERENCE_TABLES.filter((t) => !(counts[t] > 0));
}
