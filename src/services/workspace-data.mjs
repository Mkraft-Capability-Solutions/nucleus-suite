import { WORKSPACE_SESSION_RESOURCES } from './workspace-resources.mjs';

/**
 * UI configuration boundary behind the legacy readData(resource, key) calls (being retired, ADR-0008).
 *
 * The configuration is served in chunks by WORKSPACE_DATA_ENDPOINT?r=<resources>[&v=<version>]: a page loads only the
 * resources it reads (workspace-resources.mjs), the shell set before the shell's code runs and a view's set before
 * that view's code, never the whole bundle. Global configuration chunks are content-addressed by the version the
 * server layout renders, so the browser keeps them as immutable; session resources are requested apart and
 * revalidated. readData stays synchronous over what is loaded. No fixtures are bundled into the client.
 */
export const WORKSPACE_DATA_ENDPOINT = '/api/workspace-data';
const PAYLOAD_FORMAT = 1;
const SESSION_RESOURCES = new Set(WORKSPACE_SESSION_RESOURCES);
const FETCH_ATTEMPTS = 3;
const RETRY_BACKOFF_MS = 600;
const FETCH_TIMEOUT_MS = 15_000;

/** Checks the envelope and that every `expected` resource is present (field contracts are checked by the server). */
export function validateWorkspaceData(payload, expected = []) {
    if (!payload || payload.version !== PAYLOAD_FORMAT || !payload.resources || typeof payload.resources !== 'object' || Array.isArray(payload.resources)) {
        throw new Error('The workspace service returned an unsupported data format.');
    }
    for (const resource of expected) {
        if (!Object.hasOwn(payload.resources, resource)) throw new Error(`The workspace service returned an incomplete resource: ${resource}`);
    }
    return payload;
}

/** Canonical URL of one chunk (names sorted and de-duplicated), so a set always maps to the same cache entry. */
export function workspaceChunkUrl(names, version) {
    const list = [...new Set(names)].sort().map(encodeURIComponent).join(',');
    return `${WORKSPACE_DATA_ENDPOINT}?r=${list}${version ? `&v=${encodeURIComponent(version)}` : ''}`;
}

/** The requests that load `names`: global configuration (content-addressed by `version`) apart from session resources. */
export function workspaceChunkRequests(names, version) {
    const unique = [...new Set(names)];
    const global = unique.filter((name) => !SESSION_RESOURCES.has(name)).sort();
    const session = unique.filter((name) => SESSION_RESOURCES.has(name)).sort();
    const requests = [];
    if (global.length) requests.push({ names: global, url: workspaceChunkUrl(global, version) });
    if (session.length) requests.push({ names: session, url: workspaceChunkUrl(session, null) });
    return requests;
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchChunk(url) {
    let response;
    let lastError;
    for (let attempt = 0; attempt < FETCH_ATTEMPTS; attempt++) {
        if (attempt > 0) await pause(RETRY_BACKOFF_MS * attempt);
        try {
            // Default cache mode on purpose: global chunks are immutable per URL and session chunks revalidate by ETag.
            // It also lets the request reuse the <link rel="preload"> the workspace page starts (WorkspaceEntry).
            response = await fetch(url, { credentials: 'same-origin', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
            if (response.status < 500) break;
        } catch (error) {
            lastError = error;
            response = undefined;
        }
    }
    if (!response || !response.ok) {
        const problem = await response?.json().catch(() => null);
        const error = new Error(`Workspace data could not be loaded (${response?.status || lastError?.message || 'unknown'}).`);
        error.code = problem?.error?.code;
        error.status = response?.status;
        throw error;
    }
    return response.json();
}

/** HTTP transport: one request per chunk of `names`; `names === null` asks for the whole bundle (tools only). */
async function httpTransport(names, version) {
    if (names === null) return validateWorkspaceData(await fetchChunk(WORKSPACE_DATA_ENDPOINT));
    const chunks = await Promise.all(workspaceChunkRequests(names, version)
        .map(({ names: chunk, url }) => fetchChunk(url).then((payload) => validateWorkspaceData(payload, chunk))));
    return { version: PAYLOAD_FORMAT, resources: Object.assign({}, ...chunks.map((payload) => payload.resources)) };
}

/**
 * Holds the loaded resources. `load(names, version)` fetches what is missing (concurrent callers share the requests);
 * `load()` without names loads a complete snapshot (tests, tools), after which an absent resource is an error instead
 * of "not loaded yet". `transport(names | null, version)` returns `{ version: 1, resources }`.
 */
export function createWorkspaceDataService(transport, onChange = () => {}) {
    const resources = new Map();
    const pending = new Map();
    let complete = false;
    let full;
    const store = (payload, expected) => {
        validateWorkspaceData(payload, expected);
        for (const [name, value] of Object.entries(payload.resources)) resources.set(name, value);
        onChange();
    };
    return {
        load(names, version) {
            if (names === undefined) {
                if (!full) {
                    full = Promise.resolve().then(() => transport(null, version)).then((payload) => {
                        store(payload, []);
                        complete = true;
                    }).finally(() => { full = undefined; });
                }
                return full;
            }
            if (complete) return Promise.resolve();
            const waits = [];
            const missing = [];
            for (const name of new Set(names)) {
                if (resources.has(name)) continue;
                const inflight = pending.get(name);
                if (inflight) waits.push(inflight);
                else missing.push(name);
            }
            if (missing.length) {
                const request = Promise.resolve().then(() => transport(missing, version)).then((payload) => store(payload, missing)).finally(() => {
                    for (const name of missing) if (pending.get(name) === request) pending.delete(name);
                });
                for (const name of missing) pending.set(name, request);
                waits.push(request);
            }
            return Promise.all(waits).then(() => undefined);
        },
        has: (name) => resources.has(name),
        get: (name) => resources.get(name),
        isComplete: () => complete,
    };
}

let translator = null;

// Object fields whose string values are machine identifiers (chart axis/series types,
// layout enums, ids, colors, routes). Translating them breaks consumers, e.g. ECharts
// rejects `type: "Value"` with "Component yAxis.Value is used but not imported".
const NON_TRANSLATABLE_KEYS = new Set([
    'type', 'id', 'key', 'trigger', 'orient', 'position', 'align', 'verticalAlign',
    'left', 'right', 'top', 'bottom', 'width', 'height', 'color', 'backgroundColor',
    'borderColor', 'borderType', 'icon', 'symbol', 'shape', 'layout', 'mode', 'variant',
    'size', 'status', 'route', 'href', 'url', 'path', 'tab', 'targetTab', 'domain',
    'fontFamily', 'fontWeight', 'fontStyle', 'roseType', 'sort', 'stack', 'animationEasing',
    'nameLocation', 'selectedMode', 'radius', 'center', 'formatter',
]);

function translateValue(resource, key, val) {
    if (!translator) return val;
    if (typeof val === 'string') {
        return translator(resource, key, val);
    }
    if (val && typeof val === 'object' && !Array.isArray(val)) {
        const translated = {};
        for (const [k, v] of Object.entries(val)) {
            if (typeof v === 'string' && !NON_TRANSLATABLE_KEYS.has(k)) {
                translated[k] = translator(`${resource}.${key}`, k, v);
            } else {
                translated[k] = v;
            }
        }
        return translated;
    }
    return val;
}

/**
 * Translated values, computed once per resource field until the configuration or the translator changes. Menus read
 * the same fields hundreds of times per render; translating (and deep-copying) them on every read cost seconds of
 * main-thread time per page. Callers still get their own deep copy each time.
 */
const translatedValues = new Map();
let revision = 0;
const changed = () => {
    revision += 1;
    translatedValues.clear();
};

let service = createWorkspaceDataService(httpTransport, changed);
let dataVersion = null;
const requestedInBackground = new Set();

export function setWorkspaceTranslator(fn) {
    if (fn === translator) return;
    translator = fn;
    changed();
}

/** Changes whenever loaded configuration or the translator changes, so derived lookups can be memoised safely. */
export const workspaceDataRevision = () => revision;

export const hasWorkspaceResources = (names) => names.every((name) => service.has(name));

/** Loads `names` once (concurrent callers share requests). `version`: the configuration version the server rendered. */
export function loadWorkspaceResources(names, version) {
    if (version !== undefined) dataVersion = version;
    return service.load(names, dataVersion);
}

/**
 * A read of configuration nobody loaded yet (a gap in workspace-resources.mjs): load it so the pending value fills.
 * Asked once per page; a failure leaves the value empty and is reported like an uncaught error (no request storm).
 */
function requestInBackground(resource) {
    if (typeof window === 'undefined' || requestedInBackground.has(resource)) return;
    requestedInBackground.add(resource);
    service.load([resource], dataVersion).catch((error) => globalThis.reportError?.(error));
}

/** Stand-in for a value that is not loaded yet: reads through to the value once it arrives (empty until then). */
function pendingValue(resource, key) {
    const getActual = () => {
        if (!service.has(resource)) return null;
        const record = service.get(resource);
        if (!record) return null;
        return key === undefined ? record : record[key];
    };
    return new Proxy([], {
        get(target, prop) {
            const actual = getActual();
            if (actual !== null) {
                const val = actual[prop];
                return typeof val === 'function' ? val.bind(actual) : val;
            }
            if (prop === 'length') return 0;
            if (prop === Symbol.iterator) return function* () {};
            if (prop === 'toString') return () => '';
            if (prop === 'valueOf') return () => [];
            return Reflect.get(target, prop);
        },
        has(target, prop) {
            const actual = getActual();
            return actual !== null ? Reflect.has(actual, prop) : Reflect.has(target, prop);
        },
        ownKeys(target) {
            const actual = getActual();
            return actual !== null ? Reflect.ownKeys(actual) : Reflect.ownKeys(target);
        },
        getOwnPropertyDescriptor(target, prop) {
            const actual = getActual();
            return actual !== null ? Reflect.getOwnPropertyDescriptor(actual, prop) : Reflect.getOwnPropertyDescriptor(target, prop);
        }
    });
}

export const readData = (resource, key) => {
    if (!service.has(resource)) {
        if (service.isComplete()) throw new Error(`Missing workspace resource: ${resource}`);
        requestInBackground(resource);
        return pendingValue(resource, key);
    }
    const record = service.get(resource);
    if (key !== undefined && (!record || !Object.hasOwn(record, key))) throw new Error(`Missing workspace field: ${resource}.${key}`);
    const id = key === undefined ? resource : `${resource}\u0000${key}`;
    if (!translatedValues.has(id)) translatedValues.set(id, translateValue(resource, key, structuredClone(key === undefined ? record : record[key])));
    return structuredClone(translatedValues.get(id));
};

/** Dependency injection for tests and tools: loads a complete snapshot from `transport` and serves reads from it. */
export async function configureWorkspaceTransport(transport) {
    const next = createWorkspaceDataService(transport, changed);
    await next.load();
    service = next;
    requestedInBackground.clear();
    changed();
}
