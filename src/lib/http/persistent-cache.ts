/**
 * Persistent read cache (IndexedDB) behind the fetch layer in coalesce-fetch.ts, so a returning visit renders its
 * screens instantly from the last answer and refreshes them in the background.
 *
 * Safety rules (NEW_CACHING.md):
 * - Entries are keyed by the signed-in scope (tenant + user); only the active scope is ever read. Setting another
 *   scope, or none (sign-out), deletes every other scope's entries from the device.
 * - Sensitive reads are never written to the device (PERSIST_DENY): payroll and payslips, bank, tax, salary and
 *   compensation, health and medical, visa and identity documents, document files. They stay memory-only.
 * - Entries older than PERSIST_MAX_AGE_MS are ignored and pruned; the device holds at most PERSIST_MAX_ENTRIES and
 *   no single body larger than PERSIST_MAX_BODY_CHARS.
 * Every failure (private mode, quota, blocked storage) degrades to the memory-only cache; nothing throws.
 */
export type CachedRead = { body: string; status: number; contentType: string; at: number };

const DB_NAME = "nucleus-read-cache";
const DB_VERSION = 1;
const STORE = "reads";
export const PERSIST_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PERSIST_MAX_ENTRIES = 400;
const PERSIST_MAX_BODY_CHARS = 1_500_000;
const PERSIST_DENY = /(payroll|payslip|bank|tax|salary|compensation|ctc|health|medical|visa|passport|aadhaar|pan\b|\/file\b|documents\/library\/[^/?]+)/i;

export const persistable = (path: string): boolean => !PERSIST_DENY.test(path);

type Row = CachedRead & { key: string; scope: string };

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") { resolve(null); return; }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const store = request.result.createObjectStore(STORE, { keyPath: "key" });
        store.createIndex("scope", "scope");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | null> {
  return openDb().then((db) => new Promise<T | null>((resolve) => {
    if (!db) { resolve(null); return; }
    try {
      const tx = db.transaction(STORE, mode);
      const request = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request ? (request.result as T) : null);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  }));
}

/** All fresh entries of one scope, as cache keys ("<scope> GET /api/…") → reads; other scopes are deleted. */
export async function loadScope(scope: string): Promise<Map<string, CachedRead>> {
  const rows = (await run<Row[]>("readonly", (store) => store.getAll())) ?? [];
  const now = Date.now();
  const fresh = new Map<string, CachedRead>();
  const stale: string[] = [];
  for (const row of rows) {
    if (row.scope === scope && now - row.at < PERSIST_MAX_AGE_MS) fresh.set(row.key, { body: row.body, status: row.status, contentType: row.contentType, at: row.at });
    else stale.push(row.key);
  }
  if (stale.length) void run("readwrite", (store) => { for (const key of stale) store.delete(key); });
  return fresh;
}

export function saveRead(scope: string, key: string, read: CachedRead): void {
  if (read.body.length > PERSIST_MAX_BODY_CHARS) return;
  void run("readwrite", (store) => {
    store.put({ ...read, key, scope } satisfies Row);
    const count = store.count();
    count.onsuccess = () => {
      if (count.result <= PERSIST_MAX_ENTRIES) return;
      // Over the cap: drop the oldest entries of this device.
      const all = store.getAll();
      all.onsuccess = () => {
        const rows = (all.result as Row[]).sort((a, b) => a.at - b.at);
        for (const row of rows.slice(0, rows.length - PERSIST_MAX_ENTRIES)) store.delete(row.key);
      };
    };
  });
}

/** Deletes every persisted read (sign-out, a write, or a different user/tenant). */
export function clearPersisted(): void {
  void run("readwrite", (store) => store.clear());
}

/** Deletes this scope's persisted reads under one module prefix (e.g. "GET /api/v1/leave/") after a write there. */
export function dropPersistedPrefix(scope: string, keyPrefix: string): void {
  const prefix = `${scope} ${keyPrefix}`;
  void run("readwrite", (store) => {
    const request = store.openCursor();
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (String(cursor.key).startsWith(prefix)) cursor.delete();
      cursor.continue();
    };
  });
}
