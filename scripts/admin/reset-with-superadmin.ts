/**
 * Full database reset (scripts/demo/reset-database.ts). The super admin is FRESH_SUPERADMIN_EMAIL with the password
 * FRESH_SUPERADMIN_PASSWORD, both read at run time, so the secret is never typed, printed or written. Same safety flags
 * as the reset itself. Operator accounts (platform.operators) are not touched by the reset.
 *
 *   npx tsx scripts/admin/reset-with-superadmin.ts --allow-remote [--lift-guards]
 */
import { config } from "dotenv";
import { spawnSync } from "node:child_process";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
const email = process.env.FRESH_SUPERADMIN_EMAIL;
const password = process.env.FRESH_SUPERADMIN_PASSWORD;
if (!email || !password) throw new Error("FRESH_SUPERADMIN_EMAIL and FRESH_SUPERADMIN_PASSWORD must be set.");
const extra = process.argv.slice(2).filter((a) => a === "--allow-remote" || a === "--lift-guards");
const result = spawnSync("npx", ["tsx", "scripts/demo/reset-database.ts", "--confirm", ...extra, email, "Platform Superadmin"],
  { stdio: "inherit", env: { ...process.env, DEMO_PASSWORD: password } });
process.exit(result.status ?? 1);
