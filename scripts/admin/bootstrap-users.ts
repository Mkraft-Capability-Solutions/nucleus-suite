/**
 * Creates (idempotently) the platform master companies, their system roles and one user per role (ADR NEW_0018,
 * owner decision 2026-11-29). Safe on an existing database: nothing is deleted, existing passwords are untouched,
 * extra owners are reported only.
 *
 *   npm run platform:bootstrap-users                 prompts (hidden) for ONE initial password for users created now
 *   npm run platform:bootstrap-users -- --no-password  creates users without a credential (they use password reset)
 *   flags: --yes (skip the y/N target prompt), --i-know (allow a production target)
 *
 * Needs MIGRATION_DATABASE_URL (owner role). Prints ids, emails and counts; never a password or a hash.
 */
import { Writable } from "node:stream";
import { createInterface } from "node:readline";
import { hashPassword } from "better-auth/crypto";
import { emailHmac, PlatformSecretsMissing } from "../../src/server/platform-control/crypto";
import { superadminPasswordProblem } from "../../src/server/setup/fresh-database";
import { bootstrapPlatformUsers, type BootstrapReport } from "../../src/server/setup/platform-bootstrap";
import { confirmTarget, has, migrationUrl, openPool, printTable } from "../setup/shared";

export function askHidden(question: string): Promise<string> {
  let muted = false;
  const output = new Writable({ write(chunk, encoding, callback) { if (!muted) process.stdout.write(chunk, encoding as BufferEncoding); callback(); } });
  const rl = createInterface({ input: process.stdin, output, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
    muted = true;
  });
}

/** Prompts twice (hidden) and returns the better-auth hash, or null with --no-password. */
export async function promptInitialPasswordHash(): Promise<string | null> {
  if (has("no-password")) return null;
  if (!process.stdin.isTTY) throw new Error("The initial password is prompted: run in a terminal, or pass --no-password.");
  const password = await askHidden("Initial password for users created now (min 12 characters, hidden): ");
  const problem = superadminPasswordProblem(password);
  if (problem) throw new Error(problem);
  if ((await askHidden("Repeat password: ")) !== password) throw new Error("Passwords do not match.");
  return hashPassword(password);
}

/** Loads the break-glass operator's email HMAC once, so no application account can shadow it. */
export async function reservedEmailCheck(query: (text: string) => Promise<{ rows: Array<{ h: string }> }>): Promise<(email: string) => boolean> {
  const hashes = new Set((await query("select encode(email_hmac, 'hex') h from platform.operators")).rows.map((row) => row.h));
  return (email) => {
    try { return hashes.has(emailHmac(email).toString("hex")); }
    catch (error) { if (error instanceof PlatformSecretsMissing) return false; throw error; }
  };
}

export function printBootstrapReport(report: BootstrapReport): void {
  printTable(report.companies.map((c) => ({ company: c.slug, tenant: c.tenantId, created: c.created ? "yes" : "no" })));
  console.info("");
  printTable(report.users.map((u) => ({ company: u.company, email: u.email, user: u.userCreated ? "created" : "existing", membership: u.membershipCreated ? "created" : "existing", roles_added: u.rolesAdded.join(",") || "-", platform: u.platformRole ?? "-" })));
  if (report.extraOwners.length) {
    console.info("\nOwners not in the expected list (reported, not removed):");
    printTable(report.extraOwners);
  }
  for (const warning of report.warnings) console.info(`warning: ${warning}`);
}

async function main(): Promise<void> {
  const url = migrationUrl();
  await confirmTarget(url, "Create the platform master companies and users");
  const passwordHash = await promptInitialPasswordHash();
  const pool = openPool(url, false, 1);
  const client = await pool.connect();
  try {
    const isReservedEmail = await reservedEmailCheck((text) => client.query(text));
    await client.query("begin");
    const report = await bootstrapPlatformUsers(client, { passwordHash, isReservedEmail });
    await client.query("commit");
    printBootstrapReport(report);
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("bootstrap-users.ts")) {
  main().catch((error: unknown) => {
    const message = error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The command failed.";
    console.error(message);
    process.exit(1);
  });
}
