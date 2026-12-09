/**
 * Blank-value audit for every operational-module register (the generic Record table, detail panel and view dialog).
 *
 *   npx tsx --conditions=react-server scripts/audit/ops-module-blank-fields.ts [--tenant <slug>] [--sample 50] [--all]
 *
 * For each module in lib.operational-module-registry.json it reads up to --sample records from the module's real store
 * (domain projection, generic table or audit-event store, exactly as the records API does) and renders every registry
 * column and field with the UI's own `recordValue`. A column or field that shows "—" on every sampled record is reported:
 * the screen would be a grid of dashes. `--all` also prints modules without problems. Read-only (read-only transaction).
 * Exit code 1 when any module has a fully blank column or field, so it can gate a release.
 */
import { config } from "dotenv";
import { Pool } from "pg";
import registry from "../../src/config/ui/lib.operational-module-registry.json";
import { recordValue, type ModuleRecord, type OperationalModule } from "../../src/components/Workspace/operational-module/data";
import { DOMAIN_PAGE, fromRow, type TableRow } from "../../src/server/ops-modules/records";
import { resolveModuleStore } from "../../src/server/ops-modules/module-store";
import { FIELD_MAPS } from "../../src/server/ops-modules/field-maps";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });

const argv = process.argv.slice(2);
const flag = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const DEFAULT_SAMPLE = 50;
const DEFAULT_TENANT = "nucleus-suite";
const BLANK = "—";

type Finding = { module: string; title: string; store: string; records: number; blankColumns: string[]; blankFields: string[]; error?: string };

async function sampleRecords(pool: Pool, tenantId: string, moduleId: string, limit: number): Promise<{ store: string; records: ModuleRecord[] }> {
  const store = resolveModuleStore(moduleId);
  const positional = (text: string) => { let i = 0; return text.replace(/\?/g, () => `$${++i}`); };
  if (store.kind === "domain" || (store.kind === "table" && Object.hasOwn(FIELD_MAPS, moduleId))) {
    const rows = (await pool.query<TableRow>(positional(DOMAIN_PAGE(store.table, moduleId)), [tenantId, null, null, null, limit, 0])).rows;
    return { store: `domain:${store.table}`, records: rows.map(fromRow) };
  }
  if (store.kind === "table") {
    const rows = (await pool.query<TableRow>(`select id, employee_id, status, attributes, created_at, updated_at from "${store.table}" where tenant_id = $1 order by created_at desc limit ${limit}`, [tenantId])).rows;
    return { store: `table:${store.table}`, records: rows.map(fromRow) };
  }
  const rows = (await pool.query<{ entity_id: string; after: Record<string, unknown> | null; created_at: string }>(
    `select distinct on (entity_id) entity_id, after, created_at from audit_events where tenant_id = $1::uuid and entity_type = $2 order by entity_id, created_at desc limit ${limit}`,
    [tenantId, store.service.table])).rows;
  return { store: `events:${store.service.table}`, records: rows.map((r) => ({ id: r.entity_id, status: null, employeeId: null, attributes: r.after ?? {}, createdAt: r.created_at, updatedAt: null })) };
}

async function main(): Promise<void> {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) throw new Error("MIGRATION_DATABASE_URL is required.");
  const slug = flag("tenant") ?? DEFAULT_TENANT;
  const limit = Number(flag("sample") ?? DEFAULT_SAMPLE);
  const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 15_000, options: "-c default_transaction_read_only=on" });
  pool.on("error", () => undefined);
  const findings: Finding[] = [];
  try {
    const tenant = (await pool.query<{ id: string }>("select id::text from tenants where slug = $1", [slug])).rows[0];
    if (!tenant) throw new Error(`No company with slug ${slug}.`);
    for (const raw of (registry as unknown as { modules: OperationalModule[] }).modules) {
      const mod = { ...raw, fields: raw.fields ?? [], columns: raw.columns ?? [] } as OperationalModule;
      const finding: Finding = { module: mod.id, title: mod.title, store: "", records: 0, blankColumns: [], blankFields: [] };
      try {
        const { store, records } = await sampleRecords(pool, tenant.id, mod.id, limit);
        finding.store = store; finding.records = records.length;
        if (records.length) {
          const allBlank = (label: string) => records.every((record) => recordValue(record, label, mod, {}) === BLANK);
          finding.blankColumns = mod.columns.filter(allBlank);
          finding.blankFields = mod.fields.map((f) => f.label || f.key).filter((label): label is string => Boolean(label) && allBlank(label));
          if (argv.includes("--keys") && (finding.blankColumns.length || finding.blankFields.length)) {
            // Every attribute key the store returns, with one example value: the input for the field map.
            const example = new Map<string, string>();
            for (const record of records) for (const [k, v] of Object.entries(record.attributes)) {
              if (!example.has(k) && v !== null && v !== "" && typeof v !== "object") example.set(k, String(v).slice(0, 40));
              else if (!example.has(k) && v && typeof v === "object") example.set(k, JSON.stringify(v).slice(0, 60));
            }
            console.info(`## ${mod.id} fields=${JSON.stringify(mod.fields.map((f) => f.key))} columns=${JSON.stringify(mod.columns)}\n   keys: ${[...example].map(([k, v]) => `${k}=${v}`).join(" | ")}`);
          }
        }
      } catch (error) { finding.error = String((error as Error).message).slice(0, 120); }
      findings.push(finding);
    }
  } finally { await pool.end(); }

  const bad = findings.filter((f) => f.blankColumns.length || f.blankFields.length || f.error);
  for (const f of argv.includes("--all") ? findings : bad) {
    console.info(`${f.module} (${f.title}) [${f.store || "-"}] records=${f.records}${f.error ? ` ERROR ${f.error}` : ""}`);
    if (f.blankColumns.length) console.info(`   blank columns: ${f.blankColumns.join(", ")}`);
    if (f.blankFields.length) console.info(`   blank fields:  ${f.blankFields.join(", ")}`);
  }
  const empty = findings.filter((f) => !f.error && f.records === 0).map((f) => f.module);
  console.info(`\n${slug}: ${findings.length} modules; ${bad.length} with fully blank columns/fields or errors; ${empty.length} with no records${empty.length ? ` (${empty.join(", ")})` : ""}`);
  if (bad.length) process.exitCode = 1;
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error && !/postgres(ql)?:\/\//.test(error.message) ? error.message : "The audit failed.");
  process.exitCode = 1;
});
