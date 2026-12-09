/** Global (tenant-less) master data: country packs, applied once per database under platform-admin access. Idempotent. */
import type { Pool } from "pg";
import { applyMasterPlan } from "../../src/server/master-data/apply";
import { buildMasterPlan } from "../../src/server/master-data/plan";
import { COUNTRY_PACKS } from "../../src/server/master-data/packs";
import { defaultProfile } from "../../src/server/master-data/profile";

const NIL_TENANT = "00000000-0000-0000-0000-000000000000";

/** Inserts the missing global rows of every country pack in one transaction; returns the number of rows inserted. */
export async function applyGlobalMasterData(pool: Pool): Promise<number> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.platform_admin', 'true', true)");
    let inserted = 0;
    for (const country of Object.keys(COUNTRY_PACKS)) {
      const plan = buildMasterPlan(defaultProfile({ tenantSlug: "global", legalName: "Global", country }, new Date().getUTCFullYear()));
      const result = await applyMasterPlan(client, NIL_TENANT, { ...plan, rows: plan.rows.filter((r) => r.scope === "global") }, true);
      inserted += result.tables.reduce((s, t) => s + t.inserted, 0);
    }
    await client.query("commit");
    return inserted;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
