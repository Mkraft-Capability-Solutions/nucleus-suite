/**
 * Read-only check that the rows created by tests/08_seed_via_app.spec.ts exist.
 * Usage: npx tsx tests/08_assert_persistence.ts   (reads MIGRATION_DATABASE_URL via dotenv; prints and logs a summary)
 */
import fs from "node:fs";
import path from "node:path";
import { config } from "dotenv";
import { Pool } from "pg";

config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local", ".env"], quiet: true });

const ROOT = path.resolve(__dirname, "..");
const MANIFEST = path.join(ROOT, "reports", ".auth", "08_seed_manifest.json");
const LOG = path.join(ROOT, "logs", "08_persistence.log");

type Entry = { id: string; table: string; note?: string };

/** Fixed query per entity: table names are never interpolated from the manifest. */
const CHECKS: Record<string, { sql: string; byId: (entry: Entry) => string }> = {
  candidate: { sql: "select 1 from candidates where id = $1::uuid", byId: (e) => e.id },
  application: { sql: "select 1 from applications where id = $1::uuid", byId: (e) => e.id },
  offer: { sql: "select 1 from offers where id = $1::uuid", byId: (e) => e.id },
  onboarding: { sql: "select 1 from onboarding_instances where id = $1::uuid", byId: (e) => e.id },
  leave: { sql: "select 1 from leave_requests where id = $1::uuid", byId: (e) => e.id },
  punch: {
    sql: "select 1 from attendance_punches p join attendance_days d on d.id = p.attendance_day_id where d.employee_id::text || ':' || d.attendance_date::text = $1",
    byId: (e) => e.id,
  },
  timesheet: { sql: "select 1 from attendance_entries where id = $1::uuid", byId: (e) => e.id },
  announcement: { sql: "select 1 from feed_posts where id = $1::uuid", byId: (e) => e.id },
  gatePass: { sql: "select 1 from gate_passes where id = $1::uuid", byId: (e) => e.id },
  ticket: { sql: "select 1 from helpdesk_tickets where id = $1::uuid", byId: (e) => e.id },
  movement: { sql: "select 1 from employment_movement_logs where id::text = $1 or employee_id::text = $1", byId: (e) => e.id },
};

async function main(): Promise<number> {
  const url = process.env.MIGRATION_DATABASE_URL;
  const lines: string[] = [];
  const out = (line: string) => {
    lines.push(line);
    console.log(line);
  };
  if (!url) {
    out("FAIL | MIGRATION_DATABASE_URL is not set");
    return finish(lines, 1);
  }
  if (!fs.existsSync(MANIFEST)) {
    out(`FAIL | manifest not found (${path.relative(ROOT, MANIFEST)}); run the 08 seed spec first`);
    return finish(lines, 1);
  }
  const manifest = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) as Record<string, Entry>;
  const run = manifest.runId?.id ?? "unknown";
  out(`run ${run} at ${new Date().toISOString()}`);
  const pool = new Pool({ connectionString: url, max: 1 });
  let failed = 0;
  let passed = 0;
  try {
    const client = await pool.connect();
    try {
      await client.query("begin read only");
      for (const [name, check] of Object.entries(CHECKS)) {
        const entry = manifest[name];
        if (!entry) {
          out(`SKIP | ${name} | not created in this run`);
          continue;
        }
        try {
          const result = await client.query(check.sql, [check.byId(entry)]);
          if ((result.rowCount ?? 0) > 0) {
            passed += 1;
            out(`PASS | ${name} | ${entry.table}`);
          } else {
            failed += 1;
            out(`FAIL | ${name} | ${entry.table} | row not found`);
          }
        } catch (error) {
          failed += 1;
          out(`FAIL | ${name} | ${entry.table} | ${(error as Error).message}`);
          await client.query("rollback");
          await client.query("begin read only");
        }
      }
      await client.query("rollback");
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
  out(`SUMMARY | passed ${passed} | failed ${failed}`);
  return finish(lines, failed > 0 ? 1 : 0);
}

function finish(lines: string[], code: number): number {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, `${lines.join("\n")}\n`);
  return code;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`FAIL | ${(error as Error).message}`);
    process.exit(1);
  },
);
