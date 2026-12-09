import "server-only";
import { createHash } from "node:crypto";
import { promisify } from "node:util";
import { brotliCompress, constants as zlibConstants, gzip } from "node:zlib";
import { HttpError } from "@/server/platform/http";
import { WORKSPACE_SESSION_RESOURCES } from "@/services/workspace-resources.mjs";
import { workspaceContract } from "./contract.mjs";
import { workspaceResources } from "./manifest";
import { getWorkspaceData } from "./repository";
import { withSampleDataFor } from "./sample-data";

/**
 * Workspace configuration (the legacy readData() resources) served in chunks: a page asks only for the resources it
 * reads (src/services/workspace-resources.mjs) instead of the whole ~1 MB bundle.
 *
 * - Global resources are the same for every member (manifest + system_configuration_values, no tenant data). Their
 *   content hash is the configuration version; a request naming the current version can be cached as immutable.
 * - Session resources (the sample-data workbook) depend on the signed-in member's organisation and are only built
 *   for the variant the route resolved from the session; never shared as immutable.
 *
 * Serialised and compressed bodies are kept per configuration snapshot (bounded), so repeat requests cost no JSON or
 * compression work; a new snapshot (configuration edited) starts a fresh cache and a new version.
 */

/** Envelope format the client checks (src/services/workspace-data.mjs). */
const PAYLOAD_FORMAT = 1;
/** Characters of the base64url content hash used as the version (96 bits). */
const VERSION_LENGTH = 16;
const RESOURCE_NAME = /^[A-Za-z0-9._-]{1,128}$/;
const VERSION_FORMAT = /^[A-Za-z0-9_-]{1,64}$/;
/** Distinct resource sets kept per snapshot; pages ask for a handful (shell, a view, the session workbook). */
const MAX_CACHED_CHUNKS = 48;
/** Brotli quality for this JSON: within a few percent of the maximum ratio at a fraction of the CPU time. */
const BROTLI_QUALITY = 5;

export type WorkspaceEncoding = "br" | "gzip" | "identity";
export type WorkspaceVariant = Parameters<typeof withSampleDataFor>[0];
type Payload = { version: number; resources: Record<string, unknown> };

/** `names`: sorted, de-duplicated resource names, or null for the whole bundle. `version`: the version the page named. */
export type WorkspaceChunkQuery = { readonly names: readonly string[] | null; readonly version: string | null };

export type WorkspaceChunk = {
  /** Weak validator of the JSON body (the same for every content encoding). */
  readonly etag: string;
  /** The request named the current version: its URL identifies exactly this content. */
  readonly current: boolean;
  readonly encode: (encoding: WorkspaceEncoding) => Promise<Uint8Array<ArrayBuffer>>;
};

type CachedChunk = { readonly body: string; readonly etag: string; readonly encoded: Map<WorkspaceEncoding, Promise<Uint8Array<ArrayBuffer>>> };
type Snapshot = {
  readonly payload: Payload;
  readonly version: string;
  /** JSON of each global resource. */
  readonly json: ReadonlyMap<string, string>;
  readonly chunks: Map<string, CachedChunk>;
};

const SESSION_RESOURCES: ReadonlySet<string> = new Set(WORKSPACE_SESSION_RESOURCES);
const CONTRACT: Readonly<Record<string, readonly string[]>> = workspaceContract;
const FALLBACK_PAYLOAD: Payload = { version: PAYLOAD_FORMAT, resources: workspaceResources };
const snapshots = new WeakMap<Payload, Snapshot>();
const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

const invalidResource = () =>
  new HttpError({ status: 400, code: "INVALID_RESOURCE", message: "Unknown workspace resource requested.", details: [{ field: "r", issue: "unknown_resource" }] });

/** Reads `r` (comma-separated resource names) and `v` (version) from the query; an unusable `v` counts as absent. */
export function parseWorkspaceChunkQuery(params: URLSearchParams): WorkspaceChunkQuery {
  const requested = params.get("v");
  const version = requested !== null && VERSION_FORMAT.test(requested) ? requested : null;
  const list = params.get("r");
  if (list === null) return { names: null, version };
  const names = [...new Set(list.split(","))].sort();
  if (names.some((name) => !RESOURCE_NAME.test(name))) throw invalidResource();
  return { names, version };
}

/** True when the answer depends on the signed-in session: the whole bundle, or any session resource. */
export function isSessionScoped(query: WorkspaceChunkQuery): boolean {
  return query.names === null || query.names.some((name) => SESSION_RESOURCES.has(name));
}

/** Best encoding the client accepts (`q=0` refuses one); identity when it accepts neither br nor gzip. */
export function preferredEncoding(acceptEncoding: string | null): WorkspaceEncoding {
  const weights = new Map<string, number>();
  for (const part of (acceptEncoding ?? "").split(",")) {
    const [token, ...parameters] = part.trim().toLowerCase().split(";").map((value) => value.trim());
    if (!token) continue;
    const quality = parameters.find((parameter) => parameter.startsWith("q="));
    weights.set(token, quality === undefined ? 1 : Number(quality.slice(2)));
  }
  const accepts = (token: string) => (weights.get(token) ?? weights.get("*") ?? 0) > 0;
  if (accepts("br")) return "br";
  if (accepts("gzip")) return "gzip";
  return "identity";
}

/** If-None-Match against a weak validator (weak comparison, RFC 9110 §13.1.2). */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const opaque = (tag: string) => tag.trim().replace(/^W\//, "");
  return ifNoneMatch.split(",").some((tag) => tag.trim() === "*" || opaque(tag) === opaque(etag));
}

async function currentPayload(): Promise<Payload> {
  try {
    return (await getWorkspaceData()) as Payload;
  } catch (error) {
    // Same degraded mode as the repository's own database fallback: the canonical manifest, never an empty shell.
    console.warn(JSON.stringify({ event: "workspace.configuration.fallback", code: (error as { code?: string })?.code ?? "UNKNOWN" }));
    return FALLBACK_PAYLOAD;
  }
}

function snapshotOf(payload: Payload): Snapshot {
  const known = snapshots.get(payload);
  if (known) return known;
  const json = new Map<string, string>();
  const hash = createHash("sha256").update(`format:${PAYLOAD_FORMAT}\n`);
  for (const name of Object.keys(payload.resources).sort()) {
    if (SESSION_RESOURCES.has(name)) continue;
    const serialised = JSON.stringify(payload.resources[name]) ?? "null";
    json.set(name, serialised);
    hash.update(`${name}\n${serialised}\n`);
  }
  const snapshot: Snapshot = { payload, version: hash.digest("base64url").slice(0, VERSION_LENGTH), json, chunks: new Map() };
  snapshots.set(payload, snapshot);
  return snapshot;
}

/** The configuration version pages render (WorkspaceEntry); changes whenever any global resource changes. */
export async function workspaceDataVersion(): Promise<string> {
  return snapshotOf(await currentPayload()).version;
}

/** Fields the client reads from each resource must be present (the check the client used to run on the whole bundle). */
function assertContract(name: string, value: unknown): void {
  const fields = CONTRACT[name];
  if (!fields) return;
  const complete = Boolean(value) && typeof value === "object" && !Array.isArray(value) && fields.every((field) => Object.hasOwn(value as object, field));
  if (!complete) {
    throw new HttpError({ status: 500, code: "WORKSPACE_DATA_INVALID", message: "The workspace configuration is incomplete. Contact the application administrator." });
  }
}

function buildChunk(snapshot: Snapshot, names: readonly string[], variant: WorkspaceVariant | null): CachedChunk {
  // Session resources only ever come from the variant resolved for this session; without one, the empty variant.
  const scoped = names.some((name) => SESSION_RESOURCES.has(name)) ? withSampleDataFor(variant ?? "empty", snapshot.payload) : snapshot.payload;
  const entries = names.map((name) => {
    if (!Object.hasOwn(scoped.resources, name)) throw invalidResource();
    assertContract(name, scoped.resources[name]);
    const json = snapshot.json.get(name) ?? JSON.stringify(scoped.resources[name]) ?? "null";
    return `${JSON.stringify(name)}:${json}`;
  });
  const body = `{"version":${PAYLOAD_FORMAT},"resources":{${entries.join(",")}}}`;
  return { body, etag: `W/"${createHash("sha1").update(body).digest("base64url")}"`, encoded: new Map() };
}

function cachedChunk(snapshot: Snapshot, key: string, build: () => CachedChunk): CachedChunk {
  const hit = snapshot.chunks.get(key);
  if (hit) {
    snapshot.chunks.delete(key);
    snapshot.chunks.set(key, hit);
    return hit;
  }
  const chunk = build();
  snapshot.chunks.set(key, chunk);
  if (snapshot.chunks.size > MAX_CACHED_CHUNKS) {
    const oldest = snapshot.chunks.keys().next();
    if (!oldest.done) snapshot.chunks.delete(oldest.value);
  }
  return chunk;
}

function encode(chunk: CachedChunk, encoding: WorkspaceEncoding): Promise<Uint8Array<ArrayBuffer>> {
  let bytes = chunk.encoded.get(encoding);
  if (!bytes) {
    const raw = Buffer.from(chunk.body, "utf8");
    const encoded = encoding === "br"
      ? brotli(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
      : encoding === "gzip" ? gzipAsync(raw) : Promise.resolve(raw);
    // Kept as a plain byte array: every response body is a copy of it (Fetch BodyInit semantics).
    bytes = encoded.then((buffer) => new Uint8Array(buffer));
    // A failed compression is not kept: the next request tries again.
    void bytes.catch(() => chunk.encoded.delete(encoding));
    chunk.encoded.set(encoding, bytes);
  }
  return bytes;
}

/**
 * The chunk for `query`. `variant` (sample-data switch of the session's organisation) is required when the query is
 * session scoped (isSessionScoped) and ignored otherwise. Unknown resource names are a 400 INVALID_RESOURCE.
 */
export async function workspaceChunk(query: WorkspaceChunkQuery, variant: WorkspaceVariant | null): Promise<WorkspaceChunk> {
  const snapshot = snapshotOf(await currentPayload());
  const session = isSessionScoped(query);
  const names = query.names ?? Object.keys(snapshot.payload.resources).sort();
  const key = `${session ? variant ?? "empty" : "-"}|${query.names === null ? "*" : names.join(",")}`;
  const chunk = cachedChunk(snapshot, key, () => buildChunk(snapshot, names, session ? variant : null));
  return { etag: chunk.etag, current: query.version === snapshot.version, encode: (encoding) => encode(chunk, encoding) };
}
