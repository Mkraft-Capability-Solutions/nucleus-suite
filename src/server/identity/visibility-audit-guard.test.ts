import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Class-level control for the activity ladder (ADR NEW_0018 amendment): every read of `audit_events` under src/server
 * carries the actor predicate (`pm.user_id`, built from activityVisibility) unless it is listed here with the reason
 * it is not someone's activity shown to a viewer. A new unfiltered read fails this test.
 */
const EXEMPT: Readonly<Record<string, { count: number; reason: string }>> = {
  "src/server/attendance/recompute-monitor.ts": { count: 1, reason: "system recompute jobs (integration/system activity)" },
  "src/server/dashboards/boards/governance.ts": { count: 2, reason: "aggregate counts per day/action, no actor" },
  "src/server/demo-data/engine.ts": { count: 2, reason: "demo-data batch bookkeeping (platform tooling)" },
  "src/server/demo-data/service.ts": { count: 1, reason: "demo-data idempotency lookup" },
  "src/server/engagement/announcement-register.ts": { count: 1, reason: "engagement feed, public by design" },
  "src/server/engagement/recognition-register.ts": { count: 1, reason: "engagement recognition, public by design" },
  "src/server/modules/hrms-shared/engagement-announcement-register.ts": { count: 1, reason: "engagement feed, public by design" },
  "src/server/integrations/operations.ts": { count: 1, reason: "integration connection activity (system)" },
  "src/server/jobs/worker.ts": { count: 1, reason: "job routing lookup, never returned to a viewer" },
  "src/server/master-data/service.ts": { count: 1, reason: "master-data batch idempotency lookup" },
  "src/server/ops-modules/records.ts": { count: 3, reason: "record snapshots stored in audit rows, no actor returned" },
  "src/server/ops/modules-service.ts": { count: 4, reason: "record snapshots stored in audit rows, no actor returned" },
  "src/server/organization/employment-movements.ts": { count: 1, reason: "scheduled-apply idempotency check (system)" },
  "src/server/payroll/disbursement.ts": { count: 1, reason: "last calculation timestamp check, no actor returned" },
};

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return path.endsWith(".ts") && !path.endsWith(".test.ts") ? [path] : [];
  });
}

function unfilteredReads(source: string): number {
  let count = 0;
  for (const match of source.matchAll(/\b(?:from|join) audit_events\b/g)) {
    const start = source.lastIndexOf("`", match.index);
    const end = source.indexOf("`", match.index + match[0].length);
    if (!source.slice(start, end).includes("pm.user_id")) count += 1;
  }
  return count;
}

describe("activity ladder guard on audit_events reads", () => {
  it("every read filters actors, or is an exempt non-activity read", () => {
    const offenders: string[] = [];
    for (const path of files("src/server")) {
      const unfiltered = unfilteredReads(readFileSync(path, "utf8"));
      const allowed = EXEMPT[path]?.count ?? 0;
      if (unfiltered > allowed) offenders.push(`${path}: ${unfiltered} unfiltered (allowed ${allowed})`);
    }
    expect(offenders).toEqual([]);
  });
});
