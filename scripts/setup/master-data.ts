/**
 * Master-data creator CLI (the platform console /platform/master-data runs the same planner).
 *
 *   npm run master-data                                  # interactive: pick a company, edit each field, preview
 *   npm run master-data -- --tenant atlas-components-demo --defaults            # preview with country defaults
 *   npm run master-data -- --tenant atlas-components-demo --defaults --apply    # insert missing rows
 *   npm run master-data -- --profile ./company.json --apply                     # profile from a JSON file
 *
 * Preview is read-only. --apply inserts only rows whose natural key is missing; nothing is updated or deleted.
 * Reads MIGRATION_DATABASE_URL from the environment only.
 */
import { readFileSync } from "node:fs";
import { applyMasterPlan } from "../../src/server/master-data/apply";
import { buildMasterPlan } from "../../src/server/master-data/plan";
import { defaultProfile, type MasterProfile, masterProfileSchema } from "../../src/server/master-data/profile";
import { formatLines, type ListKey, parseLines } from "../../src/components/Platform/MasterData/lines";
import { ask, confirmTarget, flag, has, loadTenants, migrationUrl, openPool, printTable, tenantTx } from "./shared";

const LISTS: readonly ListKey[] = ["entities", "locations", "departments", "grades", "leaveTypes", "payComponents"];

async function prompt(label: string, current: string): Promise<string> {
  const answer = (await ask(`${label} [${current}]: `)).trim();
  return answer || current;
}

async function promptList(key: ListKey, rows: Array<Record<string, unknown>>): Promise<Array<Record<string, unknown>>> {
  console.info(`\n${key} (one per line, "|" between columns; empty line keeps the defaults, "." on its own line ends input):\n${formatLines(rows, key)}`);
  const lines: string[] = [];
  for (;;) {
    const line = await ask("> ");
    if (line.trim() === "." || (line.trim() === "" && lines.length === 0)) break;
    if (line.trim() === "") break;
    lines.push(line);
  }
  return lines.length ? parseLines(lines.join("\n"), key) : rows;
}

async function interactive(base: MasterProfile): Promise<MasterProfile> {
  const p: Record<string, unknown> = { ...base };
  for (const field of ["legalName", "country", "currency", "timezone", "statutoryRegime", "holidayRegion", "defaultLocale"] as const) p[field] = await prompt(field, String(base[field]));
  p.fiscalYearStartMonth = Number(await prompt("fiscalYearStartMonth (1-12)", String(base.fiscalYearStartMonth)));
  p.locales = (await prompt("locales (comma separated)", base.locales.join(","))).split(",").map((s) => s.trim()).filter(Boolean);
  p.holidayYears = (await prompt("holidayYears", base.holidayYears.join(","))).split(",").map(Number);
  for (const key of LISTS) p[key] = await promptList(key, base[key] as Array<Record<string, unknown>>);
  return p as MasterProfile;
}

async function main(): Promise<void> {
  const apply = has("apply");
  const url = migrationUrl();
  await confirmTarget(url, apply ? "Generate master data" : "Preview master data");
  const pool = openPool(url, !apply, 2);
  try {
    const tenants = await loadTenants(pool);
    let raw: unknown;
    const file = flag("profile");
    if (file) {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } else {
      let slug = flag("tenant");
      if (!slug) {
        console.info(`Companies: ${tenants.map((t) => t.slug).join(", ")}`);
        slug = (await ask("Company slug: ")).trim();
      }
      const tenant = tenants.find((t) => t.slug === slug);
      if (!tenant) throw new Error(`Company ${slug} not found.`);
      const base = defaultProfile({ tenantSlug: tenant.slug, legalName: tenant.legal_name || tenant.name, country: tenant.country, currency: tenant.currency, timezone: tenant.timezone }, new Date().getUTCFullYear());
      raw = has("defaults") ? base : await interactive(base);
    }
    const parsed = masterProfileSchema.safeParse(raw);
    if (!parsed.success) throw new Error(`Invalid profile: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const tenant = tenants.find((t) => t.slug === parsed.data.tenantSlug);
    if (!tenant) throw new Error(`Company ${parsed.data.tenantSlug} not found.`);
    const result = await tenantTx(pool, tenant.id, apply, (db) => applyMasterPlan(db, tenant.id, buildMasterPlan(parsed.data), apply));
    printTable(result.tables.map((t) => ({ table: t.table, planned: t.planned, existing: t.existing, [apply ? "inserted" : "to_insert"]: apply ? t.inserted : t.planned - t.existing })));
    console.info(apply ? "Committed." : "Preview only (read-only). Pass --apply to insert the missing rows.");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
