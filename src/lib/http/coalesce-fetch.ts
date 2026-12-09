/**
 * Client-side request coalescing for same-origin API reads.
 *
 * Many components independently ask for the same data on page load (profile, entitlements, alerts,
 * hierarchy…). Identical GET requests to /api/ that are in flight at the same time share ONE network
 * request; every caller receives its own clone of the response. A short "keep" window additionally lets a
 * prefetched response (started at app boot) be reused by the component that mounts a moment later.
 *
 * Only GET/HEAD without a body to same-origin /api/ URLs are coalesced; anything else passes straight
 * through. Each caller's AbortSignal still aborts that caller (the shared request continues for others).
 */
import { clearPersisted, dropPersistedPrefix, loadScope, PERSIST_MAX_AGE_MS, persistable, saveRead } from "./persistent-cache";

type Entry = { promise: Promise<Response>; done: number | null };

const inflight = new Map<string, Entry>();
/** How long a completed response may be reused (ms), per URL prefix. Default 0 = in-flight only. */
const KEEP: Array<[string, number]> = [
  ["/api/v1/cockpits/", 4_000],
  // Boot-time identity reads are requested by several providers within the same second; share one answer.
  ["/api/v1/tenant/entitlements", 3_000],
  ["/api/v1/operations/profile", 3_000],
];
const keepFor = (path: string) => KEEP.find(([prefix]) => path.startsWith(prefix))?.[1] ?? 0;

/**
 * Stale-while-revalidate cache for revisits: a repeat GET of an eligible read is answered at once from the cache and
 * ALWAYS refreshed in the background; when the refreshed answer differs, onApiRefreshed listeners are told so the
 * screen re-reads (see useApiRefresh). The cache lives in memory and, for non-sensitive reads, in IndexedDB
 * (persistent-cache.ts), so the next visit renders instantly too. It is keyed by the signed-in scope (tenant +
 * user); there are no hits until a scope is set. A scope change (sign-out, user or tenant switch) clears memory and
 * removes every other scope from the device. A write to /api/v1/<module>/ drops that module's cached reads.
 */
const SWR_MAX_STALE_MS = PERSIST_MAX_AGE_MS;
const SWR_MAX_ENTRIES = 400;
const HYDRATE_TIMEOUT_MS = 300;
/** A cached answer younger than this is served as is (no background revalidation). */
const REVALIDATE_AFTER_MS = 15_000;
/** Reads that must always come from the network: identity/auth, AI, exports and downloads, open payroll runs. */
const SWR_DENY = ["/api/auth/", "/api/v1/identity/", "/api/v1/ai/", "/api/v1/assistant/", "/api/v1/payroll/runs", "/api/v1/exports", "/api/v1/idempotency"];
type SwrEntry = { body: string; status: number; contentType: string; at: number };
const swr = new Map<string, SwrEntry>();
let swrScope: string | null = null;
/** Pending IndexedDB load for the current scope; reads wait for it (a few ms) so a revisit hits the cache. */
let hydrating: Promise<void> | null = null;

type RefreshListener = (path: string) => void;
const refreshListeners = new Set<RefreshListener>();

/** Subscribes to "this GET path has new data" (a background refresh returned a different answer). */
export function onApiRefreshed(listener: RefreshListener): () => void {
  refreshListeners.add(listener);
  return () => { refreshListeners.delete(listener); };
}

function emitRefreshed(path: string): void {
  for (const listener of refreshListeners) {
    try { listener(path); } catch { /* a listener's failure never breaks the fetch layer */ }
  }
}

const swrEligible = (path: string) => path.startsWith("/api/v1/") && !SWR_DENY.some((prefix) => path.startsWith(prefix)) && !/(export|download)/.test(path);

/** Sets the signed-in scope (tenant + user). A different scope, or null, drops every cached read. */
export function setFetchCacheScope(scope: string | null): void {
  if (scope === swrScope) return;
  swr.clear();
  swrScope = scope;
  // null = "not known yet" (session still resolving): memory is dropped, the device cache is kept. Sign-out calls
  // clearFetchCache(), which also removes the persisted reads.
  if (!scope) { hydrating = null; return; }
  // Never let a slow or blocked IndexedDB hold a page: reads wait at most HYDRATE_TIMEOUT_MS for the device cache.
  const load = Promise.race([loadScope(scope), new Promise<Map<string, SwrEntry>>((resolve) => setTimeout(() => resolve(new Map()), HYDRATE_TIMEOUT_MS))]);
  hydrating = load.then((entries) => {
    if (swrScope !== scope) return;
    for (const [key, read] of entries) if (!swr.has(key)) swr.set(key, read);
  }, () => undefined).finally(() => { if (swrScope === scope) hydrating = null; });
}

export function clearFetchCache(): void {
  swr.clear();
  clearPersisted();
}

/** Module prefix of an API path: "/api/v1/leave/requests/1" → "GET /api/v1/leave/". */
function modulePrefix(pathname: string): string {
  const parts = pathname.split("/").filter(Boolean);
  return `GET /${parts.slice(0, 3).join("/")}${parts.length > 3 ? "/" : ""}`;
}

function remember(key: string, path: string, response: Response, previous?: string): void {
  if (!swrScope || !response.ok || response.status !== 200) return;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("json")) return;
  const scope = swrScope;
  void response.clone().text().then((body) => {
    if (swrScope !== scope) return;
    if (swr.size >= SWR_MAX_ENTRIES) swr.delete(swr.keys().next().value as string);
    const read = { body, status: response.status, contentType, at: Date.now() };
    swr.set(key, read);
    if (persistable(path)) saveRead(scope, key, read);
    if (previous !== undefined && previous !== body) emitRefreshed(path);
  }, () => undefined);
}

let installed = false;

/**
 * Tenant-less principal guard (a platform operator who belongs to no company). While set, every same-origin
 * /api/v1/** call outside the allow-list is refused locally with a synthetic 403 problem response and never
 * reaches the network, so no provider, timer or effect can fire a tenant-scoped request.
 */
const TENANTLESS_ALLOW = ["/api/v1/platform/", "/api/v1/tenant/entitlements", "/api/v1/workspace/bootstrap", "/api/v1/identity/"];
export const NO_TENANT_CODE = "no-tenant";
let tenantless = false;

export function setTenantlessGuard(active: boolean): void {
  tenantless = active;
}

export function isTenantScopedPath(pathname: string): boolean {
  return pathname.startsWith("/api/v1/") && !TENANTLESS_ALLOW.some((prefix) => pathname.startsWith(prefix));
}

function refusedWithoutTenant(input: RequestInfo | URL): boolean {
  if (!tenantless || typeof window === "undefined") return false;
  try {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    return url.origin === window.location.origin && isTenantScopedPath(url.pathname);
  } catch {
    return false;
  }
}

function noTenantResponse(): Response {
  return new Response(JSON.stringify({ type: "about:blank", title: "No active organisation", status: 403, code: NO_TENANT_CODE }), {
    status: 403,
    headers: { "content-type": "application/problem+json", "x-nucleus-guard": NO_TENANT_CODE },
  });
}

function keyFor(input: RequestInfo | URL, init?: RequestInit): string | null {
  if (typeof window === "undefined") return null;
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method !== "GET" && method !== "HEAD") return null;
  if (init?.body) return null;
  const raw = input instanceof Request ? input.url : String(input);
  let url: URL;
  try { url = new URL(raw, window.location.origin); } catch { return null; }
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) return null;
  return `${method} ${url.pathname}${url.search}`;
}

function withAbort(promise: Promise<Response>, signal?: AbortSignal | null): Promise<Response> {
  if (!signal) return promise.then((response) => response.clone());
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  return new Promise<Response>((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then((response) => { signal.removeEventListener("abort", onAbort); resolve(response.clone()); },
      (error: unknown) => { signal.removeEventListener("abort", onAbort); reject(error); });
  });
}

function isApiWrite(input: RequestInfo | URL, init?: RequestInit): boolean {
  if (typeof window === "undefined") return false;
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  if (method === "GET" || method === "HEAD") return false;
  try {
    const url = new URL(input instanceof Request ? input.url : String(input), window.location.origin);
    return url.origin === window.location.origin && url.pathname.startsWith("/api/");
  } catch {
    return false;
  }
}

/** Installs the coalescing wrapper around window.fetch once per page. */
export function installFetchCoalescing(): void {
  if (installed || typeof window === "undefined" || typeof window.fetch !== "function") return;
  installed = true;
  const original = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    if (refusedWithoutTenant(input)) return Promise.resolve(noTenantResponse());
    const key = keyFor(input, init);
    if (!key) {
      if (isApiWrite(input, init)) {
        swr.clear();
        try {
          const pathname = new URL(input instanceof Request ? input.url : String(input), window.location.origin).pathname;
          if (swrScope) dropPersistedPrefix(swrScope, modulePrefix(pathname));
        } catch { /* unparsable URL: nothing persisted for it */ }
      }
      return original(input, init);
    }
    const path = key.split(" ")[1]!;
    const scopedKey = swrScope && swrEligible(path) ? `${swrScope} ${key}` : null;
    if (scopedKey && hydrating) return hydrating.then(() => answer(input, init, key));
    return answer(input, init, key);
  };

  function answer(input: RequestInfo | URL, init: RequestInit | undefined, key: string): Promise<Response> {
    const path = key.split(" ")[1]!;
    const scoped = swrScope && swrEligible(path) ? `${swrScope} ${key}` : null;
    const cachedRead = scoped ? swr.get(scoped) : undefined;
    if (scoped && cachedRead && Date.now() - cachedRead.at < SWR_MAX_STALE_MS) {
      // Revalidate in the background (shares an in-flight request), then answer from memory now. A copy that is only
      // seconds old is served without another revalidation: otherwise a payload that always differs (it carries a
      // generated-at timestamp) would refresh → notify → re-read → refresh in an endless loop.
      if (Date.now() - cachedRead.at >= REVALIDATE_AFTER_MS && !inflight.has(key)) {
        const refresh = original(input, { ...init, signal: undefined });
        const entry: Entry = { promise: refresh, done: null };
        inflight.set(key, entry);
        refresh.then((response) => {
          if (response.status === 401 || response.status === 403) {
            // Session ended or access removed: never keep showing the cached answer.
            swr.delete(scoped);
            if (swrScope) dropPersistedPrefix(swrScope, key);
            emitRefreshed(path);
            return;
          }
          remember(scoped, path, response, cachedRead.body);
        }, () => undefined)
          .finally(() => { if (inflight.get(key) === entry) inflight.delete(key); });
      }
      return Promise.resolve(new Response(cachedRead.body, { status: cachedRead.status, headers: { "content-type": cachedRead.contentType, "x-nucleus-cache": "swr" } }));
    }
    const existing = inflight.get(key);
    if (existing && (existing.done === null || Date.now() - existing.done < keepFor(key.split(" ")[1]!))) {
      return withAbort(existing.promise, init?.signal);
    }
    // The shared request is not tied to any single caller's signal.
    const shared = original(input, { ...init, signal: undefined });
    const entry: Entry = { promise: shared, done: null };
    inflight.set(key, entry);
    shared.then(
      (response) => {
        entry.done = Date.now();
        if (scoped) remember(scoped, path, response);
        const keep = response.ok ? keepFor(key.split(" ")[1]!) : 0;
        if (keep > 0) setTimeout(() => { if (inflight.get(key) === entry) inflight.delete(key); }, keep);
        else if (inflight.get(key) === entry) inflight.delete(key);
      },
      () => { if (inflight.get(key) === entry) inflight.delete(key); },
    );
    return withAbort(shared, init?.signal);
  }
}

/** Starts a GET early (e.g. the dashboard's data at app boot) so the screen that mounts next reuses it. */
export function prefetchApi(path: string): void {
  if (typeof window === "undefined") return;
  installFetchCoalescing();
  void window.fetch(path, { cache: "no-store", credentials: "same-origin" }).catch(() => undefined);
}
