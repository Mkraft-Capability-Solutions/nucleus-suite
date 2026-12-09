/**
 * One-command fresh database setup (empty Postgres: no companies, no demo data).
 *
 *   npm run db:fresh -- --dry-run        # read-only: preflight + plan, nothing written
 *   npm run db:fresh                     # y/N prompt, then runs every step
 *   flags: --yes  --allow-nonempty  --skip-superadmin  --skip-users  --copy-platform-admin-from <envfile>
 *
 * Steps: preflight, schema (standard migrator), app login role (+ .env.local.generated), global reference data,
 * superadmin user, platform master companies + one user per role (same prompted password; `--skip-users`),
 * optional break-glass operator copy, verification. Refuses the old us-east-2 host.
 * Secrets are never printed; the generated DATABASE_URL goes to the git-ignored .env.local.generated only.
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { Writable } from "node:stream";
import { createInterface } from "node:readline";
import { hashPassword } from "better-auth/crypto";
import { parse } from "dotenv";
import { Pool, type PoolClient } from "pg";
import { rlsGapFailure, tenantTablesWithoutRls } from "../../src/server/setup/schema-fingerprint";
import { decryptSecret, normaliseEmail } from "../../src/server/platform-control/crypto";
import { PLATFORM_ROLE } from "../../src/server/platform-control/policy";
import { confirmed } from "../../src/server/setup/pipeline";
import {
  APP_LOGIN_ROLE, buildAppUrl, describeFresh, emptyReferenceTables, envLine, EXTENSIONS, generatePassword, missingEnv, planFresh, preflightProblems,
  REFERENCE_TABLES, superadminPasswordProblem,
} from "../../src/server/setup/fresh-database";
import { createPgDb } from "../../src/server/ai/nucleus/knowledge-sync";
import { applyGlobalMasterData } from "./global-reference";
import { ask, flag, has, noise, printTable } from "./shared";
import { bootstrapPlatformUsers } from "../../src/server/setup/platform-bootstrap";
import { printBootstrapReport, reservedEmailCheck } from "../admin/bootstrap-users";

const DRY = has("dry-run");
const GENERATED_FILE = ".env.local.generated";
const DEFAULT_EMAIL = "superadmin@nucleus.com";
const CHILD_TIMEOUT_MS = 30 * 60_000;
const redact = (text: string) => text.replace(/postgres(ql)?:\/\/\S+/gi, "<redacted-url>");

function run(label: string, command: string, args: string[], env: NodeJS.ProcessEnv = process.env): void {
  console.info(`\n[fresh] ${label}`);
  const result = spawnSync(command, args, { encoding: "utf8", env, timeout: CHILD_TIMEOUT_MS, maxBuffer: 64 * 1024 * 1024 });
  const lines = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.split("\n").filter((l) => l.trim() && !noise(l));
  for (const line of lines.slice(-12)) console.info(`  ${redact(line)}`);
  if (result.status !== 0) throw new Error(`${label} failed (exit ${result.status ?? "timeout"}).`);
}

function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk, encoding as BufferEncoding); callback(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
    muted = true;
  });
}

async function tx<T>(pool: Pool, work: (c: PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try { await c.query("begin"); const v = await work(c); await c.query("commit"); return v; }
  catch (e) { await c.query("rollback").catch(() => undefined); throw e; }
  finally { c.release(); }
}

async function main(): Promise<void> {
  const env = process.env;
  const missing = missingEnv(env);
  const url = env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error(`Missing environment variables: ${missing.join(", ")}.`);
  const target = describeFresh(url);
  console.info(`Target database: host=${target.host} region=${target.region || "n/a"} database=${target.database}`);
  // Keep the existing break-glass admin automatically when a backup of the old env file is present.
  const backupFile = [".env.ohio.backup", ".env.local.before-fix"].find((file) => existsSync(file));
  const copyFrom = flag("copy-platform-admin-from") ?? (has("no-copy-platform-admin") ? undefined : backupFile);
  if (copyFrom && !flag("copy-platform-admin-from")) console.info(`Platform admin: will copy the existing account from ${copyFrom} (pass --no-copy-platform-admin to skip).`);
  const pool = new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 20_000 });
    pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  try {
    // 1. Preflight
    const version = Number((await pool.query<{ v: string }>("select current_setting('server_version_num') v")).rows[0]!.v.slice(0, -4));
    const userTables = (await pool.query<{ n: number }>("select count(*)::int n from pg_class c join pg_namespace s on s.oid = c.relnamespace where c.relkind in ('r','p') and s.nspname not in ('pg_catalog','information_schema','pg_toast')")).rows[0]!.n;
    const available = new Set((await pool.query<{ name: string }>("select name from pg_available_extensions")).rows.map((r) => r.name));
    const missingExtensions = EXTENSIONS.filter((e) => e.required && !available.has(e.name)).map((e) => e.name);
    const ownerUser = target.user;
    const appUser = env.DATABASE_URL ? describeFresh(env.DATABASE_URL).user : "";
    const appRoleSeparate = Boolean(appUser) && appUser !== ownerUser;
    const flags = { dryRun: DRY, allowNonEmpty: has("allow-nonempty"), skipSuperadmin: has("skip-superadmin") };
    const steps = planFresh({ userTables, appRoleSeparate, copyPlatformAdmin: Boolean(copyFrom) }, flags);
    const problems = preflightProblems({ missing, target, userTables, allowNonEmpty: flags.allowNonEmpty, pgMajor: version, missingExtensions });
    console.info(`PostgreSQL ${version}; tables present: ${userTables}; optional extensions available: ${EXTENSIONS.filter((e) => !e.required && available.has(e.name)).map((e) => e.name).join(", ") || "none"}`);
    printTable(steps.map((s, i) => ({ step: i + 1, id: s.id, run: s.run ? "yes" : "skip", detail: s.detail })));
    if (problems.length) throw new Error(problems.join("\n"));
    if (DRY) { console.info("\nDry run complete. Nothing was written."); return; }
    if (!has("yes")) {
      if (!process.stdin.isTTY) throw new Error("Not a terminal: pass --yes to confirm the target non-interactively.");
      if (!confirmed(await ask(`Set up a fresh database on ${target.host}/${target.database}? [y/N] `))) throw new Error("Cancelled.");
    }
    // Prompts first, so a typo cannot abort the run half-way.
    let email = "";
    let password = "";
    let usedEnvCredentials = false;
    let appLoginInstalled = false;
    if (!flags.skipSuperadmin) {
      const envEmail = env.FRESH_SUPERADMIN_EMAIL?.trim();
      const envPassword = env.FRESH_SUPERADMIN_PASSWORD;
      if (envEmail && envPassword) {
        // Optional non-interactive path: the owner put both keys in .env.local. They are read in-process, never printed.
        email = normaliseEmail(envEmail);
        password = envPassword;
        usedEnvCredentials = true;
        const problem = superadminPasswordProblem(password);
        if (problem) throw new Error(problem);
      } else {
        if (!process.stdin.isTTY) throw new Error("Superadmin credentials are prompted: run in a terminal, set FRESH_SUPERADMIN_EMAIL and FRESH_SUPERADMIN_PASSWORD in .env.local, or pass --skip-superadmin.");
        email = normaliseEmail((await ask(`Superadmin email [${DEFAULT_EMAIL}]: `)).trim() || DEFAULT_EMAIL);
        password = await askHidden("Superadmin password (min 12 characters, hidden): ");
        const problem = superadminPasswordProblem(password);
        if (problem) throw new Error(problem);
        if ((await askHidden("Repeat password: ")) !== password) throw new Error("Passwords do not match.");
      }
    }

    // Extensions the owner role may create.
    for (const e of EXTENSIONS) {
      if (!available.has(e.name)) continue;
      try { await pool.query(`create extension if not exists "${e.name}"`); }
      catch { if (e.required) throw new Error(`Could not create required extension ${e.name}.`); console.info(`  extension ${e.name}: not permitted, skipped`); }
    }

    // 2. Schema through the standard migrator (journal order incl. 0015, 0044-0046).
    run("schema: npm run db:migrate", "npm", ["run", "db:migrate"]);

    // 3. App login role
    let verifyUrl = env.DATABASE_URL ?? url;
    if (steps.find((s) => s.id === "roles")?.run) {
      const appPassword = generatePassword();
      await tx(pool, async (c) => {
        const exists = (await c.query("select 1 from pg_roles where rolname = $1", [APP_LOGIN_ROLE])).rowCount;
        const sql = (await c.query<{ s: string }>("select format($1, $2::text, $3::text) s", [exists ? "alter role %I login password %L" : "create role %I login password %L in role app_runtime", APP_LOGIN_ROLE, appPassword])).rows[0]!.s;
        await c.query(sql);
        if (exists) await c.query(`grant app_runtime to "${APP_LOGIN_ROLE}"`);
      });
      writeFileSync(GENERATED_FILE, `# Generated by npm run db:fresh. Copy into .env.local, then delete this file.\n${envLine("DATABASE_URL", buildAppUrl(url, APP_LOGIN_ROLE, appPassword, true))}`, { mode: 0o600 });
      if (has("update-env-local")) {
        // Replace the DATABASE_URL line in .env.local in place (backup kept); the value is never printed.
        const target = ".env.local";
        const before = readFileSync(target, "utf8");
        writeFileSync(".env.local.before-app-login", before, { mode: 0o600 });
        const line = envLine("DATABASE_URL", buildAppUrl(url, APP_LOGIN_ROLE, appPassword, true)).trimEnd();
        const lines = before.split("\n");
        let last = -1;
        lines.forEach((l, i) => { if (/^\s*DATABASE_URL\s*=/.test(l)) last = i; });
        const kept = lines.filter((l) => !/^\s*DATABASE_URL\s*=/.test(l));
        const at = last === -1 ? kept.length : Math.min(last, kept.length);
        kept.splice(at, 0, line);
        writeFileSync(target, kept.join("\n"), { mode: 0o600 });
        unlinkSync(GENERATED_FILE);
        console.info("[fresh] roles: .env.local updated with the app login (backup: .env.local.before-app-login); no generated file left behind.");
        appLoginInstalled = true;
      }
      verifyUrl = buildAppUrl(url, APP_LOGIN_ROLE, appPassword, false);
      console.info(`\n[fresh] roles: login role ${APP_LOGIN_ROLE} (member of app_runtime); pooled host ${new URL(buildAppUrl(url, APP_LOGIN_ROLE, "x", true)).hostname}; DATABASE_URL line written to ${GENERATED_FILE}`);
    }

    // 4. Global reference data (no tenants, no demo data)
    console.info("\n[fresh] reference data");
    const childEnv = { ...env, DATABASE_URL: url };
    run("system enums", "node", ["scripts/seed-system-enums.mjs"], childEnv);
    run("UI configuration to database", "npx", ["tsx", "scripts/migrate-all-to-db.ts"], childEnv);
    run("sync UI configuration", "npx", ["tsx", "scripts/demo/sync-ui-config.ts"], childEnv);
    console.info(`  global master data rows inserted: ${await applyGlobalMasterData(pool)}`);

    // 5. Superadmin application user + platform role
    if (steps.find((s) => s.id === "superadmin")?.run) {
      await tx(pool, async (c) => {
        const hash = await hashPassword(password);
        const found = (await c.query<{ id: string }>(`select id from "user" where lower(email) = $1`, [email])).rows[0];
        const userId = found?.id ?? randomUUID();
        if (!found) await c.query(`insert into "user" (id, name, email, email_verified, status) values ($1, 'Platform Superadmin', $2, true, 'active')`, [userId, email]);
        await c.query(`insert into account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3)
          on conflict (provider_id, account_id) do update set password = excluded.password, updated_at = now()`, [randomUUID(), userId, hash]);
        const granted = await c.query(`insert into platform.role_grants (user_id, role_code) values ($1, $2)
          on conflict (user_id, role_code) do update set granted_at = now(), revoked_at = null, revoked_by_operator_id = null, granted_by_operator_id = null where platform.role_grants.revoked_at is not null returning user_id`, [userId, PLATFORM_ROLE.superAdmin]);
        if (granted.rowCount) await c.query("insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail) values ('script', 'db-fresh', 'platform.role_grant', 'user', $1, $2::jsonb)", [userId, JSON.stringify({ roleCode: PLATFORM_ROLE.superAdmin })]);
        console.info(`\n[fresh] superadmin: user id ${userId} holds ${PLATFORM_ROLE.superAdmin}`);
      });
    }

    // 5a. Platform master companies, system roles and one user per role (idempotent; workforce data comes from seed:company).
    if (!flags.skipSuperadmin && !has("skip-users")) {
      const passwordHash = await hashPassword(password);
      await tx(pool, async (c) => {
        const isReservedEmail = await reservedEmailCheck((text) => c.query(text));
        const report = await bootstrapPlatformUsers(c, { passwordHash, isReservedEmail });
        console.info("\n[fresh] platform users");
        printBootstrapReport(report);
      });
    }

    // 5b. Break-glass operator
    if (copyFrom) {
      const oldUrl = parse(readFileSync(copyFrom, "utf8")).MIGRATION_DATABASE_URL;
      if (!oldUrl) throw new Error("The env file has no MIGRATION_DATABASE_URL.");
      if (describeFresh(oldUrl).host === target.host) throw new Error("The source and target databases are the same.");
      const source = new Pool({ connectionString: oldUrl, max: 1, options: "-c default_transaction_read_only=on" });
      source.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
      try {
        const rows = (await source.query("select id, email_hmac, password_hash, totp_secret_enc, totp_last_step, status, created_at, updated_at, last_login_at from platform.operators")).rows;
        if (rows.length !== 1) throw new Error(`Expected exactly one platform operator in the source database, found ${rows.length}.`);
        const r = rows[0];
        await pool.query(`insert into platform.operators (id, email_hmac, password_hash, totp_secret_enc, totp_last_step, status, created_at, updated_at, last_login_at)
          values ($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict (id) do nothing`, [r.id, r.email_hmac, r.password_hash, r.totp_secret_enc, r.totp_last_step, r.status, r.created_at, r.updated_at, r.last_login_at]);
        // Definer-only TOTP copy (migration 0057): the database verifies break-glass codes against it.
        await pool.query("insert into platform.operator_totp (operator_id, secret, last_step) values ($1, $2, $3) on conflict (operator_id) do nothing", [r.id, decryptSecret(r.totp_secret_enc), r.totp_last_step]);
        console.info("\n[fresh] platform admin: operator copied (same PLATFORM_IDENTITY_PEPPER and PLATFORM_SECRET_ENCRYPTION_KEY are required)");
      } finally { await source.end(); }
    } else {
      console.info("\n[fresh] platform admin: not copied. Create the break-glass operator with: npx tsx scripts/admin/set-platform-admin.ts");
    }

    // 5c. Assistant knowledge base (platform scope). Never fatal: keyword-only is fine, pgvector may be absent.
    if (steps.find((s) => s.id === "knowledge")?.run) {
      const knowledgeDb = createPgDb(url);
      try {
        const { syncKnowledge } = await import("../../src/server/ai/nucleus/knowledge-sync");
        const result = await syncKnowledge({ scope: "platform" }, { db: knowledgeDb });
        console.info(`\n[fresh] knowledge: ${result.upserted} platform row(s) written${result.keywordOnly ? (result.vectorColumn ? " (keyword-only: no GEMINI_API_KEY/GOOGLE_API_KEY)" : " (keyword-only: pgvector column missing)") : `, ${result.embedded} embedded`}`);
      } catch (error) {
        console.info(`\n[fresh] knowledge: skipped (${redact(error instanceof Error ? error.message : String(error))}); run npx tsx scripts/ai/ingest-knowledge.ts --apply later`);
      } finally {
        await knowledgeDb.close();
      }
    }

    await verify(pool, verifyUrl, appRoleSeparate || steps.find((s) => s.id === "roles")?.run === true);
    if (usedEnvCredentials) envCredentialReminder();
    // 6. Default companies (Nucleus HRMS and Nucleus Demo) once the users/roles bootstrap is in place; the seeder never invents users.
    if (has("seed-companies")) run("default companies: seed:company --all-defaults", "npx", ["tsx", "--conditions=react-server", "scripts/setup/seed-company.ts", "--all-defaults", "--yes"], { ...env, DATABASE_URL: env.DATABASE_URL ?? url });
    console.info("\nReady: restart `npm run dev`, sign in as superadmin, create companies at Platform console > All companies.");
    if (steps.find((s) => s.id === "roles")?.run && !appLoginInstalled) console.info(`Copy the DATABASE_URL line from ${GENERATED_FILE} into .env.local before restarting, then delete ${GENERATED_FILE}.`);
  } finally {
    await pool.end();
  }
}

async function verify(owner: Pool, appUrl: string, useApp: boolean): Promise<void> {
  console.info("\n[fresh] verify");
  const failures: string[] = [];
  const counts: Record<string, number> = {};
  for (const t of REFERENCE_TABLES) counts[t] = (await owner.query<{ n: number }>(`select count(*)::int n from "${t}"`)).rows[0]!.n;
  printTable(REFERENCE_TABLES.map((t) => ({ table: t, rows: counts[t]! })));
  const empty = emptyReferenceTables(counts);
  if (empty.length) failures.push(`empty reference tables: ${empty.join(", ")}`);
  const noRls = await tenantTablesWithoutRls(owner);
  console.info(`  tenant tables without RLS enabled: ${noRls.length}${noRls.length ? ` (${noRls.join(", ")})` : ""}`);
  const rlsGap = rlsGapFailure(noRls);
  if (rlsGap) failures.push(rlsGap);
  const forced = (await owner.query<{ n: number }>("select count(*)::int n from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and c.relforcerowsecurity")).rows[0]!.n;
  console.info(`  tables with FORCE ROW LEVEL SECURITY: ${forced}`);
  if (!useApp) { failures.push("no app-role connection available to run the tenant isolation probe"); }
  else {
    const app = new Pool({ connectionString: appUrl, max: 1, connectionTimeoutMillis: 20_000 });
      app.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
    const c = await app.connect();
    try {
      const role = (await c.query<{ bypass: boolean; member: boolean }>("select r.rolbypassrls bypass, pg_has_role(current_user, 'app_runtime', 'member') member from pg_roles r where r.rolname = current_user")).rows[0]!;
      if (role.bypass || !role.member) failures.push("application role must be NOBYPASSRLS and a member of app_runtime");
      await c.query("begin");
      const a = randomUUID(), b = randomUUID(), u = randomUUID(), m = randomUUID();
      await c.query("select set_config('app.platform_admin', 'true', true)");
      await c.query("insert into tenants (id, name, slug) values ($1, 'probe a', $3), ($2, 'probe b', $4)", [a, b, `probe-${a.slice(0, 8)}`, `probe-${b.slice(0, 8)}`]);
      await c.query(`insert into "user" (id, name, email, email_verified, status) values ($1, 'probe', $2, true, 'active')`, [u, `probe-${u}@invalid.example`]);
      await c.query("insert into memberships (id, tenant_id, user_id, role, status) values ($1, $2, $3, 'employee', 'active')", [m, b, u]);
      await c.query("insert into tenant_settings (tenant_id, locale, timezone, currency, settings) values ($1, 'en', 'UTC', 'USD', '{}'::jsonb)", [a]);
      await c.query("select set_config('app.platform_admin', 'false', true), set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true), set_config('app.membership_id', $3, true)", [b, u, m]);
      const seen = (await c.query<{ n: number }>("select count(*)::int n from tenant_settings where tenant_id = $1", [a])).rows[0]!.n;
      await c.query("savepoint xtenant");
      const crossWrite = await c.query("insert into tenant_settings (tenant_id, locale, timezone, currency, settings) values ($1, 'en', 'UTC', 'USD', '{}'::jsonb)", [a]).then(() => true, () => false);
      await c.query("rollback to savepoint xtenant");
      const ownWrite = await c.query("insert into tenant_settings (tenant_id, locale, timezone, currency, settings) values ($1, 'en', 'UTC', 'USD', '{}'::jsonb)", [b]).then(() => true, () => false);
      await c.query("rollback");
      console.info(`  app_runtime probe (rolled back): own-tenant write ${ownWrite ? "ok" : "FAILED"}; other tenant rows visible ${seen}; cross-tenant write ${crossWrite ? "ALLOWED" : "denied"}`);
      if (!ownWrite || seen !== 0 || crossWrite) failures.push("tenant isolation probe failed");
    } catch (error) {
      await c.query("rollback").catch(() => undefined);
      failures.push(`tenant isolation probe could not run: ${redact(error instanceof Error ? error.message : String(error))}`);
    } finally { c.release(); await app.end(); }
  }
  run("migration journal vs applied rows: npm run db:doctor", "npm", ["run", "db:doctor"]);
  if (failures.length) throw new Error(`Verification failed:\n- ${failures.join("\n- ")}`);
  console.info("  all checks passed");
}

function envCredentialReminder(): void {
  console.info("\nReminder: FRESH_SUPERADMIN_PASSWORD is still in .env.local. Delete that key (and FRESH_SUPERADMIN_EMAIL) now that the superadmin exists.");
}

main().catch((error: unknown) => {
  console.error(redact(error instanceof Error ? error.message : String(error)));
  process.exit(1);
});
