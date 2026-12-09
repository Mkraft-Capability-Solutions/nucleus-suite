/**
 * Creates or updates the single break-glass platform administrator (ADR NEW_0015).
 *
 *   npx tsx scripts/admin/set-platform-admin.ts                 create, or reset the password (keeps the authenticator)
 *   npx tsx scripts/admin/set-platform-admin.ts --rotate-totp   also issue a new authenticator secret
 *   npx tsx scripts/admin/set-platform-admin.ts --replace       replace a different active account (it is disabled, not deleted)
 *   npx tsx scripts/admin/set-platform-admin.ts --owner         the hidden L1 platform owner (same storage: email HMAC only)
 *   --password-env NAME                                         read the password from that environment variable
 *
 * Prompts for the email and the password (hidden, typed twice); never accepts them as arguments and never prints them.
 * A new authenticator secret is shown once as an otpauth:// URI and must be confirmed with a current code before
 * anything is saved. Idempotent: re-running for the same email converges on one active account.
 *
 * Needs MIGRATION_DATABASE_URL (owner role), PLATFORM_IDENTITY_PEPPER and PLATFORM_SECRET_ENCRYPTION_KEY from the
 * deployment's secret store. Writes platform.operators and an append-only platform.audit_events row (actor 'script').
 */
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { config } from "dotenv";
import { Pool } from "pg";
import {
  emailHmac,
  encryptSecret,
  hashPassword,
  newTotpSecret,
  normaliseEmail,
  otpauthUri,
  PASSWORD_MIN_LENGTH,
  verifyTotp,
} from "../../src/server/platform-control/crypto";
import { BREAK_GLASS } from "../../src/server/platform-control/policy";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const LOCK_KEY = 7_420_150_002;

/** Reads one line; with `hidden`, nothing typed is echoed. */
function ask(question: string, hidden = false): Promise<string> {
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) process.stdout.write(chunk, encoding as BufferEncoding);
      callback();
    },
  });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer);
    });
    muted = hidden;
  });
}

async function main() {
  const args = process.argv.slice(2);
  const envIndex = args.indexOf("--password-env");
  const passwordEnv = envIndex >= 0 ? args.splice(envIndex, 2)[1] : undefined;
  if (envIndex >= 0 && !/^[A-Z][A-Z0-9_]{2,60}$/.test(passwordEnv ?? "")) throw new Error("--password-env needs an environment variable name.");
  const flags = new Set(args);
  const unknown = [...flags].filter((flag) => !["--rotate-totp", "--replace", "--owner"].includes(flag));
  if (unknown.length) throw new Error("Unknown option. Credentials are never passed as arguments; the script prompts for them.");
  if (!process.stdin.isTTY) throw new Error("Run this in an interactive terminal.");
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required (owner role, direct endpoint).");
  emailHmac("probe@invalid.test");
  encryptSecret(Buffer.alloc(1));

  // --owner: the hidden L1 platform owner; otherwise the L0 break-glass administrator. One active account per role.
  const role = flags.has("--owner") ? "platform_owner" : "platform_admin";
  const label = role === "platform_owner" ? "platform owner" : "platform administrator";
  const email = normaliseEmail(await ask(`${label[0]!.toUpperCase()}${label.slice(1)} email (hidden): `, true));
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error("That is not a valid email address.");
  const password = passwordEnv ? (process.env[passwordEnv] ?? "") : await ask(`Password (at least ${PASSWORD_MIN_LENGTH} characters, hidden): `, true);
  if (password.length < PASSWORD_MIN_LENGTH) throw new Error(`The password must be at least ${PASSWORD_MIN_LENGTH} characters${passwordEnv ? ` (${passwordEnv})` : ""}.`);
  if (!passwordEnv && (await ask("Repeat the password (hidden): ", true)) !== password) throw new Error("The passwords do not match.");

  const emailKey = emailHmac(email).toString("hex");
  const passwordHash = await hashPassword(password);
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10000 });
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock($1)", [LOCK_KEY]);
    const existing = await client.query<{ id: string; role_code: string }>("select id, role_code from platform.operators where email_hmac = decode($1, 'hex')", [emailKey]);
    if (existing.rows[0] && existing.rows[0].role_code !== role) throw new Error("This email already belongs to the other operator role. Use a different email.");
    const others = await client.query<{ id: string }>("select id from platform.operators where status = 'active' and role_code = $2 and email_hmac <> decode($1, 'hex')", [emailKey, role]);
    if (others.rows.length && !flags.has("--replace")) {
      throw new Error(`A different ${label} is already active. Re-run with --replace to disable it and use this account.`);
    }
    for (const other of others.rows) {
      await client.query("update platform.operators set status = 'disabled', updated_at = now() where id = $1", [other.id]);
      await client.query("update platform.operator_sessions set revoked_at = now() where operator_id = $1 and revoked_at is null", [other.id]);
      await client.query("insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id) values ('script', 'cli', 'platform.operator_disable', 'operator', $1)", [other.id]);
    }

    const issueTotp = !existing.rows[0] || flags.has("--rotate-totp");
    let totpEnc: Buffer | null = null;
    let totpPlain: Buffer | null = null;
    let totpStep = 0;
    if (issueTotp) {
      const secret = newTotpSecret();
      // Shown once. The account label is generic so the email is never printed.
      process.stdout.write(`\nAdd this to your authenticator app (shown once, do not store it elsewhere):\n${otpauthUri(secret, BREAK_GLASS.issuer, role === "platform_owner" ? "platform-owner" : "platform-admin")}\n\n`);
      const step = verifyTotp(secret, (await ask("Enter the current six-digit code to confirm: ")).trim(), Date.now(), 0);
      if (step === null) throw new Error("That code did not match. Nothing was saved; run the command again.");
      totpEnc = encryptSecret(secret);
      totpPlain = secret;
      totpStep = step;
    }

    let operatorId: string;
    if (existing.rows[0]) {
      operatorId = existing.rows[0].id;
      await client.query(
        `update platform.operators set password_hash = $2, status = 'active', updated_at = now()
         ${totpEnc ? ", totp_secret_enc = decode($3, 'hex'), totp_last_step = $4" : ""} where id = $1`,
        totpEnc ? [operatorId, passwordHash, totpEnc.toString("hex"), totpStep] : [operatorId, passwordHash],
      );
      await client.query("update platform.operator_sessions set revoked_at = now() where operator_id = $1 and revoked_at is null", [operatorId]);
    } else {
      const inserted = await client.query<{ id: string }>(
        "insert into platform.operators (email_hmac, password_hash, totp_secret_enc, totp_last_step, role_code) values (decode($1, 'hex'), $2, decode($3, 'hex'), $4, $5) returning id",
        [emailKey, passwordHash, totpEnc?.toString("hex"), totpStep, role],
      );
      operatorId = inserted.rows[0]?.id ?? "";
    }
    if (totpPlain) {
      // Definer-only copy used to verify codes inside the database (migration 0057); app_runtime cannot read it.
      await client.query(
        `insert into platform.operator_totp (operator_id, secret, last_step) values ($1, decode($2, 'hex'), $3)
         on conflict (operator_id) do update set secret = excluded.secret, last_step = excluded.last_step, updated_at = now()`,
        [operatorId, totpPlain.toString("hex"), totpStep],
      );
    }
    await client.query(
      "insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail) values ('script', 'cli', $1, 'operator', $2, $3::jsonb)",
      [existing.rows[0] ? "platform.operator_update" : "platform.operator_create", operatorId, JSON.stringify({ role, totpIssued: issueTotp, replacedOthers: others.rows.length })],
    );
    await client.query("commit");
    process.stdout.write(`${existing.rows[0] ? "Updated" : "Created"} the ${label} (operator ${operatorId}). Existing break-glass sessions were ended. Sign in at /platform/login.\n`);
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  // Never echo connection strings or input values.
  const message = error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The command failed.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
