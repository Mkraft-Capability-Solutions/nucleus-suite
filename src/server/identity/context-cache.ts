import "server-only";

import { createHash } from "node:crypto";

/**
 * Short-lived, per-process cache for values every API call needs before it can do its own work
 * (session → membership → roles/permissions, tenant entitlements). Each costs a database round trip.
 *
 * Scope rules (NEW_CACHING): a key always includes the session (hashed, never stored raw) and the
 * tenant, so nothing is shared across users, tenants or roles. Entries live CONTEXT_TTL_MS at most and
 * are dropped at once on sign-out, role or entitlement changes made through this process. In other
 * instances a role change takes effect within the TTL.
 */
export const CONTEXT_TTL_MS = 20_000;
const MAX_ENTRIES = 2_000;

type Entry<T> = { value: T; expires: number; tags: string[] };
/**
 * Held on globalThis so every route bundle in the process shares one cache: Next.js may load this module once per
 * route entry, which would otherwise give each API route its own cold cache (one identity round trip per route).
 */
type ContextCacheState = { store: Map<string, Entry<unknown>>; inflight: Map<string, Promise<unknown>> };
const holder = globalThis as typeof globalThis & { __nucleusContextCache?: ContextCacheState };
holder.__nucleusContextCache ??= { store: new Map(), inflight: new Map() };
const store = holder.__nucleusContextCache.store;
/** Loads in progress, so concurrent misses for one key share a single database round trip (single-flight). */
const inflight = holder.__nucleusContextCache.inflight;

const SESSION_COOKIES = ["__Secure-mkraft.session_token", "mkraft.session_token"];

/** sha-256 of the session cookie, or null when the request carries no session. */
export function sessionKey(headers: Headers): string | null {
  const cookie = headers.get("cookie") ?? "";
  for (const name of SESSION_COOKIES) {
    const match = cookie.match(new RegExp(`(?:^|;\\s*)${name.replace(/[.]/g, "\\.")}=([^;]+)`));
    if (match?.[1]) return createHash("sha256").update(match[1]).digest("hex");
  }
  const bearer = headers.get("authorization");
  return bearer ? createHash("sha256").update(bearer).digest("hex") : null;
}

export async function cached<T>(key: string, tags: string[], load: () => Promise<T>, ttlMs = CONTEXT_TTL_MS): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.value as T;
  const running = inflight.get(key);
  if (running) return running as Promise<T>;
  const pending = load().finally(() => inflight.delete(key));
  inflight.set(key, pending);
  const value = await pending;
  if (store.size >= MAX_ENTRIES) {
    for (const [k, e] of store) if (e.expires <= now) store.delete(k);
    if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value as string);
  }
  store.set(key, { value, expires: now + ttlMs, tags });
  return value;
}

/**
 * Seeds an entry that a combined query already loaded (e.g. tenant entitlements read in the same
 * round trip as the authorization context), so the next `cached` call for the key is a hit.
 */
export function prime<T>(key: string, tags: string[], value: T, ttlMs = CONTEXT_TTL_MS): void {
  if (store.size >= MAX_ENTRIES) store.delete(store.keys().next().value as string);
  store.set(key, { value, expires: Date.now() + ttlMs, tags });
}

/** Drops every entry carrying one of the tags (session:<hash>, tenant:<id>, user:<id>). */
export function invalidate(...tags: string[]): void {
  for (const [key, entry] of store) if (entry.tags.some((tag) => tags.includes(tag))) store.delete(key);
}

export function clearContextCache(): void {
  store.clear();
  inflight.clear();
}
