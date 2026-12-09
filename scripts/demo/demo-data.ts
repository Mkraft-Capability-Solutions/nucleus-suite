/**
 * Demo-data engine CLI (the path for big runs; the platform API runs the same engine with bounded work).
 *
 *   npx tsx scripts/demo/demo-data.ts --mode seed --tenant nexora-technologies --domain it --countries in --headcount 150 \
 *       --modules core,operational,gaps --documents offer,appointment,payslips,policy_ack,expat_records [--apply]
 *   npx tsx scripts/demo/demo-data.ts --mode clean-transactional --tenant mkraft --confirm mkraft --apply
 *   npx tsx scripts/demo/demo-data.ts --mode clean-demo --all --confirm ALL --apply
 *   npx tsx scripts/demo/demo-data.ts --mode clean-demo --tenant mkraft --legal-entity <uuid> --apply
 *
 * Without --apply it is a dry run: every step runs in a transaction that is rolled back and the counts are reported.
 * Other flags: --gender-ratio 0.45 --expat-share 0.1 --currencies INR,AED --currency-assignment entity|employee
 *   --split-share 0.3 --fx stored|manual --rates AED=24.1,GBP=112 --joining 2018-01-01:2026-10-01 --history 6 --email-domain nucleus.com --link-existing-users --legal-entity-id <uuid|auto> --logo <url>
 * Module fillers run the existing seeders: conglomerate (MKraft group scenarios), core (seed-domain-density), operational
 * (seed-operational-records), gaps (seed-fill-gaps). Reads MIGRATION_DATABASE_URL from the environment only.
 * The report is printed and written to reports/demo-data/<batchId>.json.
 *
 *   npx tsx --conditions=react-server scripts/demo/demo-data.ts --scan-alerts mkraft,nexora-technologies
 * runs the compliance alert scan (scanTenantAlerts under the worker's system access) for each tenant and prints the
 * open alert counts per category and severity.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { Pool } from "pg";
import { runDemoData, type ModuleRunner, type TxRunner } from "../../src/server/demo-data/engine";
import { parseDemoOptions } from "../../src/server/demo-data/options";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const has = (name: string) => argv.includes(`--${name}`);
const list = (name: string) => flag(name)?.split(",").map((v) => v.trim()).filter(Boolean);
const num = (name: string) => (flag(name) === undefined ? undefined : Number(flag(name)));

/** Max time one module filler may run before it is reported as failed. */
const FILLER_TIMEOUT_MS = 30 * 60_000;
const FILLERS: Record<string, string> = {
  conglomerate: "scripts/demo/seed-conglomerate.ts",
  core: "scripts/demo/seed-domain-density.ts",
  operational: "scripts/demo/seed-operational-records.ts",
  gaps: "scripts/demo/seed-fill-gaps.ts",
};

function options() {
  const tenantSlug = flag("tenant");
  const entity = flag("legal-entity");
  const scope = has("all") ? { kind: "all" } : entity ? { kind: "legal_entity", tenantSlug, legalEntityId: entity } : { kind: "tenant", tenantSlug };
  const joining = flag("joining")?.split(":");
  const rates = Object.fromEntries((list("rates") ?? []).map((pair) => { const [code, value] = pair.split("="); return [code, Number(value)]; }));
  return parseDemoOptions({
    mode: flag("mode") ?? "seed", scope, companyDomain: flag("domain"), countries: list("countries"), legalEntity: flag("legal-entity-id"),
    headcount: num("headcount"), genderRatio: num("gender-ratio"), joiningDateRange: joining ? { from: joining[0], to: joining[1] } : undefined,
    historyMonths: num("history"), expatShare: num("expat-share"),
    multiCurrency: list("currencies") ? { enabled: true, currencies: list("currencies"), assignment: flag("currency-assignment"), splitPayShare: num("split-share"), fxSource: flag("fx"), manualRates: rates } : undefined,
    modules: list("modules"), documents: list("documents"), logo: flag("logo"), emailDomain: flag("email-domain"), linkExistingUsers: has("link-existing-users"), ownerEmail: flag("owner-email"), dryRun: !has("apply"), confirm: flag("confirm"),
  });
}

async function scanAlerts(pool: Pool, slugs: string[]): Promise<void> {
  const { scanTenantAlerts } = await import("../../src/server/alerts/engine");
  for (const slug of slugs) {
    const tenant = (await pool.query<{ id: string }>("select id::text from tenants where slug = $1", [slug])).rows[0];
    if (!tenant) throw new Error(`Tenant ${slug} not found.`);
    const summary = await scanTenantAlerts(tenant.id);
    const counts = await pool.query(`select alert_category, severity, status, count(*)::int n from compliance_alerts where tenant_id = $1 group by 1, 2, 3 order by 1, 2`, [tenant.id]);
    console.info(JSON.stringify({ tenant: slug, summary: { candidates: summary.candidates, open: summary.open, resolved: summary.resolved }, open: counts.rows }));
  }
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const scan = list("scan-alerts");
  if (scan) {
    const scanPool = new Pool({ connectionString: url, max: 1 });
        scanPool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
    try { await scanAlerts(scanPool, scan); } finally { await scanPool.end(); }
    process.exit(0);
  }
  const parsed = options();
  // keepAlive: long generation steps must not let Neon's proxy close an open transaction as idle.
  const pool = new Pool({ connectionString: url, max: 2, keepAlive: true, keepAliveInitialDelayMillis: 10_000 });
  pool.on("error", (error) => console.warn(`  database connection dropped and will be reopened (${(error as { code?: string }).code ?? error.message})`));
  const tx: TxRunner = async (work, commit) => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const value = await work(client);
      await client.query(commit ? "commit" : "rollback");
      return value;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  };
  const modules: ModuleRunner = async (filler, tenantSlug) => {
    const script = FILLERS[filler]!;
    const args = ["tsx", script, "--apply", ...(filler === "core" ? ["--tenant", tenantSlug] : [])];
    console.info(`[demo-data] running ${filler} for ${tenantSlug}`);
    const result = spawnSync("npx", args, { encoding: "utf8", timeout: FILLER_TIMEOUT_MS, env: process.env, maxBuffer: 64 * 1024 * 1024 });
    const lines = `${result.stdout ?? ""}\n${result.stderr ?? ""}`.split("\n").filter((l) => l.trim() && !/SSL modes|libpq|pg-connection-string|trace-warnings|verify-full|^To prepare|^- If you want|^See https/.test(l));
    if (result.status !== 0) lines.push(`exit ${result.status ?? "timeout"}: failed`);
    return lines.slice(-40);
  };
  try {
    const report = await runDemoData({ tx, options: parsed, actor: { userId: null, label: "cli" }, modules });
    const dir = path.join(process.cwd(), "reports", "demo-data");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, `${report.batchId}.json`), JSON.stringify(report, null, 2));
    console.info(JSON.stringify(report, null, 2));
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? (process.env.DEMO_DATA_DEBUG ? error.stack : error.message) : error);
  process.exit(1);
});
