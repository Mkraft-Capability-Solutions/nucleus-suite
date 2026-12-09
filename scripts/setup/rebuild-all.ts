/**
 * One command for the whole local setup: migrations, optional full reset, reference data, the four companies with
 * every table and column filled, approval workflows, platform accounts, and read-only audits. Every secret is read from
 * the environment (.env.local) at run time; nothing is printed or written.
 *
 *   npm run setup:all      migrations, reference data, the two hidden operator accounts (asks for their two emails;
 *                          the authenticator QR appears at their first sign-in), platform accounts and audits.
 *                          Keeps all company data.
 *   --reset --allow-remote (maintenance only) also wipes and reseeds the four companies.
 *
 * Env: MIGRATION_DATABASE_URL, S_DEFAULT_PASSWORD, FRESH_SUPERADMIN_EMAIL, FRESH_SUPERADMIN_PASSWORD (both passwords at
 * least 12 characters), PLATFORM_IDENTITY_PEPPER and PLATFORM_SECRET_ENCRYPTION_KEY (operators only), DEMO_PASSWORD
 * (company users created by the sheet load).
 */
import { spawnSync } from "node:child_process";
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const argv = new Set(process.argv.slice(2));
const reset = argv.has("--reset");
// The hidden operator emails are typed at the prompt (never stored in plain text), so this step runs only interactively.
const operators = !argv.has("--no-operators") && Boolean(process.stdin.isTTY);
const remote = argv.has("--allow-remote") ? ["--allow-remote"] : [];

function step(title: string, cmd: string, args: string[]): void {
  console.info(`\n=== ${title}`);
  const started = Date.now();
  const result = spawnSync(cmd, args, { stdio: "inherit", env: process.env });
  if (result.status !== 0) {
    console.error(`FAILED: ${title} (exit ${result.status ?? "signal"}). Fix and re-run; every step is idempotent.`);
    process.exit(result.status ?? 1);
  }
  console.info(`--- ${title}: ok in ${Math.round((Date.now() - started) / 1000)}s`);
}

async function tenantSlugs(): Promise<string[]> {
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 });
  pool.on("error", () => undefined);
  try {
    const rows = await pool.query<{ slug: string }>("select slug from tenants where status <> 'archived' order by slug");
    return rows.rows.map((r) => r.slug);
  } finally {
    await pool.end();
  }
}

async function main(): Promise<void> {
  if (!process.env.MIGRATION_DATABASE_URL) throw new Error("MIGRATION_DATABASE_URL is required.");
  step("1. Migrations", "npx", ["tsx", "scripts/migrate.ts"]);
  if (reset) step("2. Full reset (all company data deleted)", "npx", ["tsx", "scripts/admin/reset-with-superadmin.ts", ...remote, "--lift-guards"]);
  step("3a. System enums", "node", ["scripts/seed-system-enums.mjs"]);
  step("3b. Reference configuration", "npx", ["tsx", "scripts/migrate-all-to-db.ts"]);
  step("3c. UI configuration", "npx", ["tsx", "scripts/demo/sync-ui-config.ts"]);
  if (reset) {
    step("4a. Build the master sheet", "npx", ["tsx", "--conditions=react-server", "scripts/seed/build-master-sheet.ts"]);
    step("4b. Load the four companies", "npx", ["tsx", "--conditions=react-server", "scripts/seed/from-sheet.ts", "--apply"]);
    for (const slug of await tenantSlugs()) {
      step(`5. Workflows and column fill: ${slug}`, "npx", ["tsx", "--conditions=react-server", "scripts/demo/seed-volume.ts", "--tenant", slug, "--apply", "--only", "workflows,gaps"]);
    }
  }
  if (operators) step("6. Platform admin and platform owner (emails typed hidden)", "npx", ["tsx", "scripts/admin/create-operators.ts"]);
  step("7. Platform accounts (L0-L3)", "npx", ["tsx", "scripts/admin/provision-platform-accounts.ts", "--apply"]);
  step("7b. Demo login \"view as\" switch (demo@ of each company only)", "npx", ["tsx", "scripts/admin/demo-persona-grants.ts", "--apply"]);
  step("8a. Audit: every table and column filled", "npx", ["tsx", "scripts/audit/column-fill.ts"]);
  step("8b. Audit: headcount", "npx", ["tsx", "scripts/audit/headcount.ts"]);
  step("8c. Audit: logins", "npx", ["tsx", "scripts/audit/login-matrix.ts"]);
  console.info("\nAll steps passed.");
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "Setup failed.");
  process.exitCode = 1;
});
