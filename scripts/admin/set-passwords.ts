/**
 * Sets sign-in passwords: one user, or every user in bulk. Values never appear in source, arguments or output.
 *
 *   npx tsx scripts/admin/set-passwords.ts --email user@example.com            prompts for the password (hidden, twice)
 *   npx tsx scripts/admin/set-passwords.ts --email user@example.com --from-env N_DEFAULT_PASSWORD
 *   npx tsx scripts/admin/set-passwords.ts --bulk                             dry run: lists who would change
 *   npx tsx scripts/admin/set-passwords.ts --bulk --apply                     writes
 *
 * Bulk rule (owner directive 2026-12-08): the hidden operators (platform admin, platform owner) get S_DEFAULT_PASSWORD;
 * users holding super_admin or saas_admin get FRESH_SUPERADMIN_PASSWORD; every other application user gets
 * N_DEFAULT_PASSWORD. All come from the environment (.env.local / .env). Minimum length is
 * 12 characters everywhere. Changed users have their sessions revoked and an auth_security_events row is written.
 * Needs MIGRATION_DATABASE_URL (owner role). Prints e-mails and counts only.
 */
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { config } from "dotenv";
import { Pool } from "pg";
import { hashPassword as hashAppPassword } from "better-auth/crypto";
import { hashPassword as hashOperatorPassword, PASSWORD_MIN_LENGTH } from "../../src/server/platform-control/crypto";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
const has = (name: string) => args.includes(`--${name}`);

function ask(question: string, hidden: boolean): Promise<string> {
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk, encoding as BufferEncoding); callback(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => { rl.close(); if (hidden) process.stdout.write("\n"); resolve(answer); });
    muted = hidden;
  });
}

function checked(value: string | undefined, label: string): string {
  if (!value) throw new Error(`${label} is not set.`);
  if (value.length < PASSWORD_MIN_LENGTH) throw new Error(`${label} must be at least ${PASSWORD_MIN_LENGTH} characters.`);
  if (value.length > 128) throw new Error(`${label} must be at most 128 characters.`);
  return value;
}

type AppUser = { id: string; email: string };

async function setAppPassword(pool: Pool, user: AppUser, password: string, reason: string): Promise<void> {
  const hash = await hashAppPassword(password);
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(
      `insert into account (id, account_id, provider_id, user_id, password) values ($1, $2, 'credential', $2, $3)
       on conflict (provider_id, account_id) do update set password = excluded.password, updated_at = now()`,
      [randomUUID(), user.id, hash],
    );
    await client.query("delete from session where user_id = $1", [user.id]);
    await client.query(
      "insert into auth_security_events (target_user_id, event_type, metadata) values ($1, 'admin_password_set', $2::jsonb)",
      [user.id, JSON.stringify({ delivery: reason, sessionsRevoked: true })],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

async function setOperatorPassword(pool: Pool, password: string): Promise<number> {
  const exists = (await pool.query("select to_regclass('platform.operators') as t")).rows[0]?.t;
  if (!exists) return 0;
  const active = (await pool.query<{ id: string }>("select id from platform.operators where status = 'active'")).rows;
  if (active.length !== 1) return 0;
  const hash = await hashOperatorPassword(password);
  const operatorId = active[0]!.id;
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("update platform.operators set password_hash = $2, updated_at = now() where id = $1", [operatorId, hash]);
    await client.query("update platform.operator_sessions set revoked_at = now() where operator_id = $1 and revoked_at is null", [operatorId]);
    await client.query(
      "insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id) values ('script', 'cli', 'platform.operator_password_set', 'operator', $1)",
      [operatorId],
    );
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return 1;
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required (owner role).");
  const pool = new Pool({ connectionString: url, max: 2, connectionTimeoutMillis: 15_000 });
  try {
    const email = flag("email")?.trim().toLowerCase();
    if (email) {
      const user = (await pool.query<AppUser>(`select id, email from "user" where lower(email) = $1`, [email])).rows[0];
      if (!user) throw new Error("No user exists with that email address.");
      const fromEnv = flag("from-env");
      let password: string;
      if (fromEnv) {
        password = checked(process.env[fromEnv], fromEnv);
      } else {
        if (!process.stdin.isTTY) throw new Error("Run in a terminal, or pass --from-env <VARIABLE>.");
        password = checked(await ask(`Password for ${user.email} (min ${PASSWORD_MIN_LENGTH}, hidden): `, true), "The password");
        if ((await ask("Repeat the password (hidden): ", true)) !== password) throw new Error("The passwords do not match.");
      }
      await setAppPassword(pool, user, password, "operator");
      console.info(`Password set for ${user.email}. Sessions revoked.`);
      return;
    }
    if (!has("bulk")) throw new Error("Pass --email <address> or --bulk [--apply].");

    const users = (await pool.query<AppUser>(`select id, email from "user" where status = 'active' order by email`)).rows;
    const granted = new Set((await pool.query<{ user_id: string }>(
      "select user_id from platform.role_grants where role_code in ('super_admin', 'saas_admin') and revoked_at is null")).rows.map((r) => r.user_id));
    const privileged = users.filter((u) => granted.has(u.id));
    const others = users.filter((u) => !privileged.includes(u));
    const operatorRows = (await pool.query("select count(*)::int n from platform.operators where status = 'active'").catch(() => ({ rows: [{ n: 0 }] }))).rows[0]?.n ?? 0;
    console.info(`S_DEFAULT_PASSWORD: hidden operator account(s): ${operatorRows}`);
    console.info(`FRESH_SUPERADMIN_PASSWORD: ${privileged.map((u) => u.email).join(", ") || "no super admin or SaaS admin"}`);
    console.info(`N_DEFAULT_PASSWORD: ${others.length} other user(s)${others.length ? `: ${others.map((u) => u.email).join(", ")}` : ""}`);
    if (!has("apply")) {
      console.info("Dry run. Nothing was written. Re-run with --apply.");
      return;
    }
    const s = checked(process.env.S_DEFAULT_PASSWORD, "S_DEFAULT_PASSWORD");
    const f = privileged.length ? checked(process.env.FRESH_SUPERADMIN_PASSWORD, "FRESH_SUPERADMIN_PASSWORD") : "";
    const n = others.length ? checked(process.env.N_DEFAULT_PASSWORD, "N_DEFAULT_PASSWORD") : "";
    const operators = await setOperatorPassword(pool, s);
    for (const user of privileged) await setAppPassword(pool, user, f, "bulk-default-privileged");
    for (const user of others) await setAppPassword(pool, user, n, "bulk-default");
    console.info(`Done: operator ${operators}, privileged ${privileged.length}, others ${others.length}. All their sessions were revoked.`);
  } finally {
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Setting passwords failed.");
  process.exitCode = 1;
});
