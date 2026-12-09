/**
 * Creates (or resets) the two hidden operator accounts with the password from S_DEFAULT_PASSWORD and NO authenticator:
 * the first sign-in at /platform/login shows a QR code to add to the authenticator app; every later sign-in needs its
 * code. The emails are typed once at the prompt (hidden) or passed as arguments; only their keyed hash is stored, and
 * they are never printed, logged or written to a file.
 *
 *   npx tsx scripts/admin/create-operators.ts                         prompts for both emails (hidden)
 *   npx tsx scripts/admin/create-operators.ts --admin-email A --owner-email B
 *
 * For each role: an existing account with that email is reset (password, authenticator cleared, sessions ended); any
 * other active account of the same role is disabled. Audited in platform.audit_events (actor 'script').
 * Needs MIGRATION_DATABASE_URL (owner role) and PLATFORM_IDENTITY_PEPPER.
 */
import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { config } from "dotenv";
import { Pool, type PoolClient } from "pg";
import { emailHmac, hashPassword, normaliseEmail, PASSWORD_MIN_LENGTH } from "../../src/server/platform-control/crypto";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };

function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk, encoding as BufferEncoding); callback(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => { rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); }); muted = true; });
}

async function emailFor(argName: string, label: string): Promise<string> {
  const raw = flag(argName) ?? (process.stdin.isTTY ? await askHidden(`${label} email (hidden): `) : "");
  const email = normaliseEmail(raw);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new Error(`${label}: not a valid email address.`);
  return email;
}

async function upsert(client: PoolClient, role: "platform_admin" | "platform_owner", email: string, passwordHash: string): Promise<string> {
  const key = emailHmac(email).toString("hex");
  const found = await client.query<{ id: string; role_code: string }>("select id, role_code from platform.operators where email_hmac = decode($1, 'hex')", [key]);
  if (found.rows[0] && found.rows[0].role_code !== role) throw new Error("The two accounts need different emails.");
  const others = await client.query<{ id: string }>("select id from platform.operators where role_code = $1 and status = 'active' and email_hmac <> decode($2, 'hex')", [role, key]);
  for (const other of others.rows) {
    await client.query("update platform.operators set status = 'disabled', updated_at = now() where id = $1", [other.id]);
    await client.query("update platform.operator_sessions set revoked_at = now() where operator_id = $1 and revoked_at is null", [other.id]);
    await client.query("insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id) values ('script', 'cli', 'platform.operator_disable', 'operator', $1)", [other.id]);
  }
  let id = found.rows[0]?.id;
  if (id) {
    await client.query("update platform.operators set password_hash = $2, status = 'active', totp_secret_enc = null, totp_last_step = 0, updated_at = now() where id = $1", [id, passwordHash]);
    await client.query("update platform.operator_sessions set revoked_at = now() where operator_id = $1 and revoked_at is null", [id]);
  } else {
    id = (await client.query<{ id: string }>("insert into platform.operators (email_hmac, password_hash, role_code) values (decode($1, 'hex'), $2, $3) returning id", [key, passwordHash, role])).rows[0]!.id;
  }
  // Authenticator is enrolled at the first sign-in (migration 0077).
  await client.query("delete from platform.operator_totp where operator_id = $1", [id]);
  await client.query("delete from platform.operator_totp_pending where operator_id = $1", [id]);
  await client.query("insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail) values ('script', 'cli', $1, 'operator', $2, $3::jsonb)",
    [found.rows[0] ? "platform.operator_update" : "platform.operator_create", id, JSON.stringify({ role, authenticator: "enrol_at_first_sign_in", replacedOthers: others.rows.length })]);
  return id;
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const password = process.env.S_DEFAULT_PASSWORD ?? "";
  if (password.length < PASSWORD_MIN_LENGTH) throw new Error(`S_DEFAULT_PASSWORD must be set and at least ${PASSWORD_MIN_LENGTH} characters.`);
  emailHmac("probe@invalid.test");
  const adminEmail = await emailFor("admin-email", "Break-glass platform admin");
  const ownerEmail = await emailFor("owner-email", "Platform owner");
  if (adminEmail === ownerEmail) throw new Error("The two accounts need different emails.");
  const passwordHash = await hashPassword(password);
  const pool = new Pool({ connectionString: url, max: 1 });
  pool.on("error", () => undefined);
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock($1)", [7_420_150_002]);
    await upsert(client, "platform_admin", adminEmail, passwordHash);
    await upsert(client, "platform_owner", ownerEmail, passwordHash);
    await client.query("commit");
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
  console.info("Platform admin and platform owner are ready. First sign-in at /platform/login: leave the code empty, scan the QR code, enter the code.");
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "Failed.");
  process.exitCode = 1;
});
