/**
 * Grants or revokes a control-plane role (platform.role_grants) for an existing application user (ADR NEW_0015).
 *
 *   npx tsx scripts/admin/grant-platform-role.ts            prompts for the user's email; grants super_admin
 *   npx tsx scripts/admin/grant-platform-role.ts --revoke   prompts for the email; revokes super_admin
 *   add --email <address> to skip the prompt, and --role <platform_owner|super_admin|saas_admin> for another role
 *
 * The email is prompted, never stored in source. Idempotent; each change appends a platform.audit_events row (actor 'script').
 * Needs MIGRATION_DATABASE_URL (owner role). Prints ids only.
 */
import { createInterface } from "node:readline/promises";
import { config } from "dotenv";
import { Pool } from "pg";
import { normaliseEmail } from "../../src/server/platform-control/crypto";
import { PLATFORM_ROLE } from "../../src/server/platform-control/policy";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

async function main() {
  const revoke = process.argv.includes("--revoke");
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required (owner role, direct endpoint).");
  const flag = (name: string) => { const index = process.argv.indexOf(`--${name}`); return index >= 0 ? process.argv[index + 1] : undefined; };
  let email = flag("email");
  if (!email) {
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    email = await rl.question("User email: ");
    rl.close();
  }
  email = normaliseEmail(email);
  const requested = flag("role") ?? PLATFORM_ROLE.superAdmin;
  const role = (Object.values(PLATFORM_ROLE) as string[]).includes(requested) ? requested : null;
  if (!role) throw new Error(`Unknown platform role. Use one of: ${Object.values(PLATFORM_ROLE).join(", ")}.`);

  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 10000 });
  const client = await pool.connect();
  try {
    await client.query("begin");
    const user = await client.query<{ id: string; status: string }>(`select id, status from "user" where lower(email) = $1`, [email]);
    const subject = user.rows[0];
    if (!subject) throw new Error("No user exists with this email.");
    const changed = revoke
      ? await client.query("update platform.role_grants set revoked_at = now() where user_id = $1 and role_code = $2 and revoked_at is null returning user_id", [subject.id, role])
      : await client.query(
          `insert into platform.role_grants (user_id, role_code) values ($1, $2)
           on conflict (user_id, role_code) do update set granted_at = now(), revoked_at = null, revoked_by_operator_id = null, granted_by_operator_id = null
           where platform.role_grants.revoked_at is not null returning user_id`,
          [subject.id, role],
        );
    if (!revoke && subject.status !== "active") throw new Error("This user account is not active.");
    if (changed.rowCount) {
      await client.query(
        "insert into platform.audit_events (actor_kind, actor_ref, action, target_type, target_id, detail) values ('script', 'cli', $1, 'user', $2, $3::jsonb)",
        [revoke ? "platform.role_revoke" : "platform.role_grant", subject.id, JSON.stringify({ roleCode: role })],
      );
    }
    await client.query("commit");
    process.stdout.write(`${JSON.stringify({ result: changed.rowCount ? (revoke ? "revoked" : "granted") : "unchanged", userId: subject.id, role })}\n`);
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The command failed.";
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
