/** Volume phase, finish: settles employee status from the exit cases, refreshes compliance alerts and reports what is still empty (with the reason). */
import { spawnSync } from "node:child_process";
import { classifyTable, EMPTY_REASON_TEXT, emptyReason } from "../../../src/server/setup/table-catalog";
import { applyExitStatus } from "./people";
import type { Ctx } from "./core";

const SCAN_TIMEOUT_MS = 10 * 60_000;

export async function finish(ctx: Ctx): Promise<string> {
  const flipped = await applyExitStatus(ctx, ctx.today);
  const scan = spawnSync("npx", ["tsx", "--conditions=react-server", "scripts/demo/demo-data.ts", "--scan-alerts", ctx.slug], { encoding: "utf8", env: process.env, timeout: SCAN_TIMEOUT_MS });
  const alerts = scan.status === 0 ? "compliance scan ok" : `compliance scan failed (exit ${scan.status ?? "timeout"})`;
  const tables = (await ctx.pool.query<{ table_name: string }>(`select t.table_name from information_schema.tables t where t.table_schema = 'public' and t.table_type = 'BASE TABLE'
    and exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t.table_name and c.column_name = 'tenant_id') order by 1`)).rows;
  const empty: string[] = [];
  for (const t of tables) {
    const n = (await ctx.pool.query<{ n: number }>(`select exists (select 1 from "${t.table_name}" where tenant_id::text = $1)::int n`, [ctx.tenantId])).rows[0]!.n;
    if (n) continue;
    const cls = classifyTable(t.table_name, true);
    const reason = emptyReason(t.table_name, cls);
    empty.push(`${t.table_name} [${cls}: ${reason ? EMPTY_REASON_TEXT[reason] : "no source rows for the seeder"}]`);
  }
  empty.forEach((line) => ctx.log(`still empty: ${line}`));
  return `${flipped} employee status change(s); ${alerts}; ${empty.length} table(s) still empty`;
}
