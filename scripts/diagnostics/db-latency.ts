/** Read-only latency probe: times `select 1` over the Neon HTTP driver and over a pooled TCP connection. */
import { config } from "dotenv";
import { neon } from "@neondatabase/serverless";
import { Pool } from "pg";
config({ path: [process.env.NUCLEUS_ENV_FILE || ".env.local"], quiet: true });
async function time(label: string, run: () => Promise<unknown>, n = 6): Promise<void> {
  const samples: number[] = [];
  for (let i = 0; i < n; i += 1) { const t = performance.now(); await run(); samples.push(Math.round(performance.now() - t)); }
  console.info(`${label}: ${samples.join(", ")} ms`);
}
async function main(): Promise<void> {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is required.");
  const http = neon(url);
  await time("neon-http select 1", () => http`select 1`);
  const pool = new Pool({ connectionString: url, max: 2 });
  await time("pg-pool select 1", () => pool.query("select 1"));
  await pool.end();
}
main().catch((e: unknown) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
