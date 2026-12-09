/**
 * Shared building blocks of the volume phase (scripts/demo/seed-volume.ts): context, deterministic identifiers,
 * the seeded random helpers (TypeScript and SQL flavours) and small date helpers.
 *
 * Idempotency rests on two rules used by every section:
 *   1. a row's primary key is derived from its natural key (`volumeId`, SQL: `uid`), so a re-run proposes the same ids
 *      and `on conflict do nothing` / `where not exists` makes the second run a no-op;
 *   2. every random decision is a pure function of the natural key and SEED (`rngFor`, SQL: `rnd`), so a resumed or
 *      repeated run decides exactly as the first one did.
 */
import { createHash } from "node:crypto";
import type { Pool, PoolClient } from "pg";

/** Seed of every pseudo-random decision. Changing it regenerates a different (but still deterministic) dataset. */
export const DEFAULT_SEED = 20261129;
/** Numeric generator knob: environment override (set by `seed:from-sheet` from 19_volume_settings) or the default. */
export function knob(name: string, fallback: number): number {
  const raw = process.env[`NUCLEUS_SEED_${name}`];
  const n = raw === undefined || raw === "" ? NaN : Number(raw);
  return Number.isFinite(n) ? n : fallback;
}
export const SEED = knob("RANDOM_SEED", DEFAULT_SEED);

/** Tenant id as text; every statement binds the tenant as `$1` and refers to it through these two expressions. */
export const T = "($1::text)";
export const TU = "(($1::text)::uuid)";

export type Phase = { log: (message: string) => void };
export type Ctx = {
  pool: Pool;
  tenantId: string;
  slug: string;
  /** Company calendar date today (tenant timezone). */
  today: string;
  /** First day of the 12-month window (first of the month, 11 months before the current month). */
  windowStart: string;
  /** First day of the 5-quarter attrition window. */
  attritionStart: string;
  /** Start / end (today for the current quarter) of each of the last five quarters, oldest first. */
  quarters: Array<{ start: string; end: string }>;
  timezone: string;
  /** Owner approval required: add functional role templates to recognised mailboxes (off unless --grant-functional-roles). */
  grantFunctionalRoles: boolean;
  emailDomain: string;
  months: string[];
  log: (message: string) => void;
};

/** Deterministic uuid for a natural key, identical to the SQL `uid()` below (md5 rendered as a uuid). */
export function volumeId(tenantId: string, namespace: string, key: string): string {
  const h = createHash("md5").update(`vol:${namespace}:${tenantId}:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** SQL expression for the same uuid; `key` is any SQL text expression. The tenant is `$1`. */
export const uid = (namespace: string, key: string): string => `md5('vol:${namespace}:' || ${T} || ':' || (${key}))::uuid`;

/** SQL pseudo-random number in [0, 1) from a text key; `salt` separates independent decisions. */
export const rnd = (key: string, salt: number): string => `((abs(hashtextextended(${key}, ${SEED + salt})) % 1000000) / 1000000.0)`;

/** Seeded generator (mulberry32) for a text key; same key, same sequence. */
export function rngFor(key: string): () => number {
  let a = createHash("md5").update(`${SEED}:${key}`).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const pickOf = <V,>(items: readonly V[], r: number): V => items[Math.min(items.length - 1, Math.floor(r * items.length))] as V;

const DAY_MS = 86_400_000;
export const toDate = (iso: string): Date => new Date(`${iso}T00:00:00Z`);
export const iso = (d: Date): string => d.toISOString().slice(0, 10);
export const addDays = (isoDate: string, days: number): string => iso(new Date(toDate(isoDate).getTime() + days * DAY_MS));
export const daysBetween = (from: string, to: string): number => Math.round((toDate(to).getTime() - toDate(from).getTime()) / DAY_MS);
export const dow = (isoDate: string): number => toDate(isoDate).getUTCDay();
export const monthOf = (isoDate: string): string => isoDate.slice(0, 7);
export function addMonths(isoDate: string, months: number): string {
  const d = toDate(isoDate);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, d.getUTCDate())));
}
export const monthStart = (period: string): string => `${period}-01`;
export const monthEnd = (period: string): string => iso(new Date(Date.UTC(Number(period.slice(0, 4)), Number(period.slice(5, 7)), 0)));

/** Runs `work` in one transaction with the tenant context set exactly as the other seed scripts do. */
export async function inTenantTx<R>(ctx: Pick<Ctx, "pool" | "tenantId">, work: (db: PoolClient) => Promise<R>): Promise<R> {
  const client = await ctx.pool.connect();
  try {
    await client.query("begin");
    await client.query("select set_config('app.tenant_id', $1, true), set_config('app.platform_admin', 'true', true)", [ctx.tenantId]);
    const value = await work(client);
    await client.query("commit");
    return value;
  } catch (error) {
    await client.query("rollback").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Splits an array into chunks (multi-row statements stay below the parameter and payload limits). */
export function chunks<V>(items: readonly V[], size: number): V[][] {
  const out: V[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
