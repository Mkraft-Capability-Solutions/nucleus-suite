/**
 * Step 4: provision the three domain companies (IT, Manufacturing, Services) through the platform
 * service the /platform console uses (same validation, module entitlements, role templates, audit).
 *
 *   npx tsx --conditions=react-server scripts/04_seed_companies.ts
 *
 * Idempotent: a company whose slug already exists is left as it is. The acting platform admin is
 * PLATFORM_ACTOR_EMAIL (default superadmin@nucleus.com). Output: logs/04_seed_companies.log
 */
import { config } from "dotenv";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
import { appendFileSync, mkdirSync } from "node:fs";
import { Pool } from "pg";
import { MODULE_CATALOG } from "../src/lib/entitlements/catalog";
import { COMPANIES } from "./nucleus/companies";
import type { PlatformAdmin } from "../src/server/platform-admin/access";
import { scriptPrincipal } from "../src/server/platform-control/policy";

const LOG = "logs/04_seed_companies.log";
const log = (line: string) => { console.info(line); appendFileSync(LOG, `${new Date().toISOString()} ${line}\n`); };

async function main() {
  mkdirSync("logs", { recursive: true });
  const { createPlatformTenant } = await import("../src/server/platform-admin/service");
  const pool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 });
  try {
    const actorEmail = (process.env.PLATFORM_ACTOR_EMAIL ?? "superadmin@nucleus.com").toLowerCase();
    const actor = (await pool.query<{ id: string; email: string; name: string }>(`select id, email, name from "user" where lower(email) = $1`, [actorEmail])).rows[0];
    if (!actor) throw new Error(`Platform actor ${actorEmail} does not exist.`);
    // Setup scripts act as the owner-role 'script' actor (ADR NEW_0018, migration 0057), not as a signed-in principal.
    const admin: PlatformAdmin = scriptPrincipal("seed-companies", actor);
    const modules = MODULE_CATALOG.map((module) => module.key);
    for (const company of COMPANIES) {
      const existing = (await pool.query<{ id: string }>(`select id from tenants where slug = $1`, [company.slug])).rows[0];
      if (existing) { log(`${company.key} ${company.slug}: exists (${existing.id.slice(0, 8)}…), unchanged`); continue; }
      const owner = company.people.find((person) => person.roles.includes("owner"))!;
      const created = await createPlatformTenant(admin, {
        name: company.name, legalName: company.legalName, slug: company.slug, timezone: "Asia/Kolkata", currency: "INR",
        ownerName: `${owner.first} ${owner.last}`, ownerEmail: owner.email, modules,
      });
      log(`${company.key} ${company.slug}: created with ${created.modules.length} modules, owner ${owner.email}`);
    }
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => { log(`FAILED: ${(error as Error).message}`); process.exitCode = 1; });
