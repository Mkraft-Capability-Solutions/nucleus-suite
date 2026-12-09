/**
 * Pure planner for `npm run platform:setup`: target classification, pending-migration detection and the ordered
 * step list. The script (scripts/setup/platform-setup.ts) executes what this returns.
 */

export type TargetEnvironment = "local" | "remote" | "production";
export type Target = { host: string; database: string; environment: TargetEnvironment };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "postgres", "host.docker.internal"]);

/**
 * Host and database name only (never user or password). Production when the deploy environment says so
 * (VERCEL_ENV / NUCLEUS_DEPLOY_ENV = production) or the host / database name contains "prod".
 */
export function describeTarget(url: string, env: Readonly<Record<string, string | undefined>>): Target {
  const parsed = new URL(url);
  const host = parsed.hostname;
  const database = decodeURIComponent(parsed.pathname.replace(/^\//, "")) || "postgres";
  const declared = [env.VERCEL_ENV, env.NUCLEUS_DEPLOY_ENV].some((value) => value?.toLowerCase() === "production");
  const named = /(^|[^a-z])prod/i.test(host) || /(^|[^a-z])prod/i.test(database);
  const environment: TargetEnvironment = declared || named ? "production" : LOCAL_HOSTS.has(host) ? "local" : "remote";
  return { host, database, environment };
}

export type JournalEntry = { idx: number; when: number; tag: string };

/** Drizzle applies every journal entry newer than the latest applied `created_at`; the same rule decides "pending". */
export function pendingMigrations(journal: readonly JournalEntry[], appliedCreatedAt: ReadonlyArray<number | string>): JournalEntry[] {
  const latest = appliedCreatedAt.reduce<number>((max, value) => Math.max(max, Number(value)), Number.NEGATIVE_INFINITY);
  return journal.filter((entry) => entry.when > latest);
}

/** SQL files without a journal entry (Drizzle never applies them) and journal entries without a file. */
export function journalDrift(sqlFiles: readonly string[], journal: readonly JournalEntry[]): { unjournaled: string[]; missingFiles: string[] } {
  const tags = new Set(journal.map((e) => e.tag));
  const files = new Set(sqlFiles.map((f) => f.replace(/\.sql$/, "")));
  return { unjournaled: [...files].filter((f) => !tags.has(f)).sort(), missingFiles: [...tags].filter((t) => !files.has(t)).sort() };
}

export type SetupFlags = { dryRun: boolean; skipDemo: boolean; skipMaster: boolean };
export type SetupState = {
  pendingMigrations: number;
  tenantsWithoutMaster: string[];
  blankTenants: string[];
  fillTables: number;
  readModelRefresh: boolean;
};

export type StepId = "confirm_target" | "migrate" | "sync_ui_config" | "master_data" | "demo_tenants" | "fill_empty" | "read_models" | "knowledge" | "coverage";
export type Step = { id: StepId; run: boolean; detail: string };

/** Ordered step list. Dry runs keep every step but each one only reports what it would do. */
export function planSetup(state: SetupState, flags: SetupFlags): Step[] {
  return [
    { id: "confirm_target", run: true, detail: "print host/database, confirm, refuse production without --i-know" },
    { id: "migrate", run: state.pendingMigrations > 0, detail: `${state.pendingMigrations} pending migration(s) via npm run db:migrate` },
    { id: "sync_ui_config", run: true, detail: "src/config/ui/*.json -> system_configuration_values (changed keys only)" },
    { id: "master_data", run: !flags.skipMaster && state.tenantsWithoutMaster.length > 0, detail: `master data for: ${state.tenantsWithoutMaster.join(", ") || "none needed"}` },
    { id: "demo_tenants", run: !flags.skipDemo && state.blankTenants.length > 0, detail: `demo workforce for blank tenants: ${state.blankTenants.join(", ") || "none"}` },
    { id: "fill_empty", run: !flags.skipDemo && state.fillTables > 0, detail: `${state.fillTables} table(s) empty for at least one tenant -> per-domain seeders` },
    { id: "read_models", run: state.readModelRefresh, detail: state.readModelRefresh ? "dash_refresh_dirty(0)" : "no dashboard read model installed" },
    { id: "knowledge", run: true, detail: "assistant knowledge base: platform rows (screens, actions, guides); keyword-only without a Gemini key" },
    { id: "coverage", run: true, detail: "tables still empty, with reason" },
  ];
}

/** True when the operator's answer confirms. Anything but y / yes is a refusal. */
export function confirmed(answer: string): boolean {
  return /^(y|yes)$/i.test(answer.trim());
}

/** Whether setup may proceed against this target. */
export function guardTarget(target: Target, iKnow: boolean): { ok: true } | { ok: false; reason: string } {
  if (target.environment === "production" && !iKnow) return { ok: false, reason: "Target looks like production. Re-run with --i-know if this is intended." };
  return { ok: true };
}
