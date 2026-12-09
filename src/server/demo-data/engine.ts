import { randomUUID } from "node:crypto";
import { type Catalog, loadCatalog } from "./catalog";
import { cleanTenant } from "./clean";
import { type Db, exec, ident, one, rows } from "./db";
import { seedDocuments } from "./documents";
import { classify } from "./fk-order";
import type { DemoOptions } from "./options";
import { type DemoReport, ReportBuilder } from "./report";
import { applyLogo, currencySummary, seedEmployees, type TenantRow } from "./seed";
import { demoTag } from "./tags";

/** Runs `work` in one transaction; commits when `commit` is true, otherwise rolls back (dry run). */
export type TxRunner = <T>(work: (db: Db) => Promise<T>, commit: boolean) => Promise<T>;
/** Runs one module filler for a tenant after the employees exist (CLI: the demo seeders). Returns log lines. */
export type ModuleRunner = (module: DemoOptions["modules"][number], tenantSlug: string) => Promise<string[]>;
export type Actor = { userId: string | null; label: string };

async function resolveTenants(db: Db, options: DemoOptions): Promise<TenantRow[]> {
  const list = await rows<TenantRow>(db, `select id::text, slug, name, default_currency currency from tenants
    where ($1::text is null or slug = $1) order by slug`, [options.scope.kind === "all" ? null : options.scope.tenantSlug]);
  if (!list.length) throw new Error("Tenant not found.");
  if (options.scope.kind === "legal_entity") {
    const entity = await one<{ id: string }>(db, `select id from legal_entities where tenant_id = $1 and id = $2`, [list[0]!.id, options.scope.legalEntityId]);
    if (!entity) throw new Error("Legal entity does not belong to the tenant.");
  }
  return list;
}

/** Row count per tenant-scoped table, in one statement. */
export async function snapshot(db: Db, catalog: Catalog, tenantId: string): Promise<Map<string, number>> {
  const tables = [...catalog.tables.values()].filter((t) => t.hasTenant).map((t) => t.name).sort();
  const sql = tables.map((t) => `select '${t}' t, count(*)::int n from ${ident(t)} where tenant_id::text = $1::text`).join(" union all ");
  const result = await rows<{ t: string; n: number }>(db, sql, [tenantId]);
  return new Map(result.map((r) => [r.t, r.n]));
}

/** Adds the batch tag to every jsonb-tagged row of the tenant created since the batch started (module fillers included). */
async function tagRecent(db: Db, catalog: Catalog, tenantId: string, batchId: string, since: string): Promise<void> {
  const tag = JSON.stringify(demoTag(batchId));
  for (const info of catalog.tables.values()) {
    if (!info.hasTenant || !info.tagColumn || !info.hasCreatedAt || classify(info.name) === "never") continue;
    const col = ident(info.tagColumn);
    await exec(db, `update ${ident(info.name)} set ${col} = coalesce(${col}, '{}'::jsonb) || $3::jsonb
      where tenant_id = $1 and created_at >= $2::timestamptz and not coalesce(${col}, '{}'::jsonb) ? 'demoBatch'`, [tenantId, since, tag]);
  }
}

async function audit(db: Db, tenantId: string, report: DemoReport, actor: Actor, extra: Record<string, unknown>): Promise<void> {
  await exec(db, `insert into audit_events (tenant_id, actor_user_id, action, entity_type, entity_id, reason, after)
    values ($1, $2, $3, 'demo_data_batch', $4, $5, $6::jsonb)`,
    [tenantId, actor.userId, `demo_data.${report.mode}`, report.batchId, `Demo data ${report.mode} by ${actor.label}`, JSON.stringify({ ...report, ...extra })]);
}

/** The demo-data engine: seed or clean for the scope in `options`, returning the report contract. */
export async function runDemoData(args: { tx: TxRunner; options: DemoOptions; actor: Actor; modules?: ModuleRunner; batchId?: string; auditExtra?: Record<string, unknown> }): Promise<DemoReport> {
  const { tx, options, actor } = args;
  const batchId = args.batchId ?? randomUUID();
  const startedAt = new Date().toISOString();
  const commit = !options.dryRun;
  const { tenants, catalog } = await tx(async (db) => ({ tenants: await resolveTenants(db, options), catalog: await loadCatalog(db) }), false);
  const report = new ReportBuilder({ batchId, mode: options.mode, scope: options.scope, dryRun: options.dryRun, startedAt, actor: actor.label,
    tenant: options.scope.kind === "all" ? "ALL" : tenants[0]!.slug });

  if (options.mode !== "seed") {
    const mode = options.mode === "clean-demo" ? "demo" : "transactional";
    for (const tenant of tenants) {
      await tx(async (db) => {
        const result = await cleanTenant(db, catalog, tenant.id, mode, options.scope);
        for (const [table, n] of result.deleted) report.deleted(table, n);
        for (const [table, n] of result.nullified) report.skipped(table, n, "reference cleared, row kept");
        report.warnings.push(...result.warnings.map((w) => `${tenant.slug}: ${w}`));
        report.errors.push(...result.errors.map((e) => `${tenant.slug}: ${e}`));
        if (result.sequencesReset.length) report.warnings.push(`${tenant.slug}: sequences restarted: ${result.sequencesReset.join(", ")}`);
        const personas = await one<{ n: number }>(db, `select count(*)::int n from employees e where e.tenant_id = $1 and exists (select 1 from memberships m where m.tenant_id = e.tenant_id and m.employee_id = e.id)`, [tenant.id]);
        if (personas?.n) report.warnings.push(`${tenant.slug}: ${personas.n} sign-in persona employee(s) kept.`);
        if (commit) await audit(db, tenant.id, report.build(), actor, args.auditExtra ?? {});
      }, commit);
    }
    return report.build();
  }

  const tenant = tenants[0]!;
  report.groupCurrency = tenant.currency;
  const before = await tx((db) => snapshot(db, catalog, tenant.id), false);
  const run = async (filler: DemoOptions["modules"][number]) => {
    if (!args.modules) return;
    const lines = await args.modules(filler, tenant.slug);
    report.warnings.push(...lines.filter((l) => /fail|error/i.test(l)).map((l) => `${filler}: ${l}`));
  };
  if (options.modules.length && (!args.modules || options.dryRun)) {
    report.warnings.push(options.dryRun ? "Dry run: module fillers do not run; counts cover employees and documents only." : "Module fillers run only from the CLI; employees and documents were created.");
  }
  const live = commit && args.modules;
  if (live && options.modules.includes("conglomerate")) await run("conglomerate");
  await tx(async (db) => {
    const created = await seedEmployees(db, tenant, options, batchId, report);
    await seedDocuments(db, tenant, created, options.documents, batchId, report);
    if (options.logo) await applyLogo(db, tenant.id, options.logo, report);
    if (!commit) {
      report.delta(before, await snapshot(db, catalog, tenant.id));
      report.byCurrency = await currencySummary(db, tenant, options);
    }
  }, commit);
  if (live) for (const filler of ["conglomerate", "core", "operational", "gaps"] as const) if (options.modules.includes(filler)) await run(filler);
  if (commit) {
    await tx(async (db) => {
      await tagRecent(db, catalog, tenant.id, batchId, startedAt);
      report.delta(before, await snapshot(db, catalog, tenant.id));
      report.byCurrency = await currencySummary(db, tenant, options);
      await audit(db, tenant.id, report.build(), actor, args.auditExtra ?? {});
    }, true);
  }
  return report.build();
}

/** Recent reports from audit_events (newest first), one per batch. */
export async function recentBatches(db: Db, limit: number): Promise<DemoReport[]> {
  const result = await rows<{ after: DemoReport }>(db, `select after from audit_events
    where entity_type = 'demo_data_batch' and action like 'demo_data.%' order by created_at desc limit $1`, [limit * 8]);
  const seen = new Set<string>();
  return result.map((r) => r.after).filter((r) => !seen.has(r.batchId) && Boolean(seen.add(r.batchId))).slice(0, limit);
}
