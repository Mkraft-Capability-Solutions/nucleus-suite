/**
 * Asset register demo data per company, written through the asset services (the same validation, RLS and audit as the
 * Asset register screen): catalogue intake (`registerCatalogAsset`), allocation to active employees (`allocateAsset`) and
 * a few returns (`returnAsset`). Feeds Asset operations (S11), which reads `asset_catalog` + `asset_assignments`.
 * Earlier seeds only wrote `hardware_assets`, which no register reads, so every S11 figure was empty.
 *
 * Idempotent: asset tags are deterministic (AST-0001…); a tag already registered is skipped, and an asset already
 * allocated or returned is left alone. The actor is an active member holding employee.write.
 *
 *   npx tsx --conditions=react-server scripts/demo/seed-assets.ts                     dry run (plan only)
 *   npx tsx --conditions=react-server scripts/demo/seed-assets.ts --apply             every company with employees
 *   npx tsx --conditions=react-server scripts/demo/seed-assets.ts --tenant <slug> --apply
 */
import { config } from "dotenv";
import { Pool } from "pg";
import { activeMemberEmails, accessOf } from "./member-access";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const APPLY = argv.includes("--apply");

/** Assets per company and how they are spread over the register states. */
const ASSETS_PER_COMPANY = 18;
const ALLOCATED_SHARE = 0.65;
const RETURNED_COUNT = 2;
const MODELS: Readonly<Record<string, ReadonlyArray<readonly [string, string]>>> = {
  laptop: [["Dell", "Latitude 7440"], ["Lenovo", "ThinkPad T14"], ["HP", "EliteBook 840"], ["Apple", "MacBook Air M3"]],
  phone: [["Samsung", "Galaxy A55"], ["Apple", "iPhone 15"]],
  tablet: [["Samsung", "Galaxy Tab S9"], ["Apple", "iPad 10th gen"]],
  monitor: [["Dell", "P2423D"], ["LG", "27UP650"]],
  headset: [["Jabra", "Evolve2 50"], ["Poly", "Voyager 4320"]],
};
const FALLBACK_MODEL: readonly [string, string] = ["Generic", "Standard issue"];
const DAY_MS = 86_400_000;
const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const pool = new Pool({ connectionString: url, max: 1 });
  const { picklistValues } = await import("../../src/lib/picklists");
  const { registerCatalogAsset, registerCatalogAssetSchema } = await import("../../src/server/assets/catalog-intake");
  const { allocateAsset, allocateAssetSchema, returnAsset, returnAssetSchema } = await import("../../src/server/assets/service");
  const types = picklistValues("PL_ASSET_TYPE");
  const conditions = picklistValues("PL_ASSET_CONDITION");
  const returnConditions = picklistValues("PL_ASSET_RETURN_CONDITION").filter((c) => c !== "damaged" && c !== "lost");
  try {
    const slugs = flag("tenant") ? [flag("tenant")!] : (await pool.query<{ slug: string }>(
      `select t.slug from tenants t where t.status = 'active' and exists (select 1 from employees e where e.tenant_id = t.id and e.status = 'active') order by t.slug`)).rows.map((r) => r.slug);
    for (const slug of slugs) {
      let actor = null;
      for (const email of await activeMemberEmails(pool, slug)) {
        const access = await accessOf(pool, slug, email);
        if (access?.context.permissions.includes("employee.write")) { actor = access; break; }
      }
      if (!actor) { console.info(`${slug}: skipped (no member with employee.write)`); continue; }
      const employees = (await pool.query<{ id: string }>(
        // Only people who had joined before the earliest issue date (the service refuses an issue before joining).
        `select id::text id from employees where tenant_id = $1::uuid and status = 'active'
            and (joining_date is null or joining_date <= $2::date) order by employee_code, id limit 200`, [actor.tenantId, isoDay(-60 - ASSETS_PER_COMPANY)])).rows;
      const existing = new Map((await pool.query<{ code: string; id: string; held: boolean; returned: boolean }>(
        `select ac.attributes->>'asset_code' code, ac.id::text id,
                exists (select 1 from asset_assignments aa where aa.tenant_id = ac.tenant_id and aa.asset_id = ac.id) held,
                lower(coalesce(ac.attributes->>'status', '')) = 'returned' returned
           from asset_catalog ac where ac.tenant_id = $1::uuid and ac.attributes ? 'asset_code'`, [actor.tenantId])).rows.map((r) => [r.code.toLowerCase(), r]));
      const allocateUpTo = Math.min(Math.round(ASSETS_PER_COMPANY * ALLOCATED_SHARE), employees.length);
      let registered = 0; let allocated = 0; let returned = 0;
      for (let n = 1; n <= ASSETS_PER_COMPANY; n += 1) {
        const code = `AST-${String(n).padStart(4, "0")}`;
        const type = types[(n - 1) % types.length]!;
        const [brand, model] = (MODELS[type] ?? [FALLBACK_MODEL])[n % (MODELS[type]?.length ?? 1)] ?? FALLBACK_MODEL;
        let row = existing.get(code.toLowerCase());
        if (!APPLY) { if (!row) registered += 1; continue; }
        if (!row) {
          const input = registerCatalogAssetSchema.parse({
            assetCode: code, assetType: type, brand, model, serialNumber: `${slug.slice(0, 3).toUpperCase()}${code.replace("-", "")}${n * 7919}`,
            condition: conditions[n % conditions.length], clearanceItem: n % 3 !== 0,
          });
          const created = await registerCatalogAsset(actor, input, crypto.randomUUID());
          row = { code, id: created.id, held: false, returned: false };
          registered += 1;
        }
        if (row.held || n > allocateUpTo) continue;
        const employee = employees[(n - 1) % employees.length]!;
        // Expected returns spread over overdue, due soon and later, so the board's due panels have real rows.
        const expectedReturn = n % 4 === 0 ? isoDay(-5 - n) : n % 4 === 1 ? isoDay(3 + n) : n % 4 === 2 ? isoDay(90 + n) : undefined;
        await allocateAsset(actor, row.id, allocateAssetSchema.parse({
          employeeId: employee.id, issuedOn: isoDay(-60 - n), conditionAtIssue: conditions[0], acknowledgedByEmployee: n % 3 !== 1,
          ...(expectedReturn ? { expectedReturn } : {}), reason: "Issued for daily work",
        }), crypto.randomUUID());
        allocated += 1;
        if (n <= RETURNED_COUNT && returnConditions.length) {
          await returnAsset(actor, row.id, returnAssetSchema.parse({ condition: returnConditions[0], returnedOn: isoDay(-n), reason: "Returned on role change" }), crypto.randomUUID());
          returned += 1;
        }
      }
      console.info(`${slug}: ${APPLY ? "" : "would register "}${registered} registered, ${allocated} allocated, ${returned} returned`);
    }
    if (!APPLY) console.info("Dry run: pass --apply to write.");
  } finally {
    await pool.end();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The asset seed failed.");
  process.exitCode = 1;
});
