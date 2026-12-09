import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { beforeEach, describe, expect, it, vi } from "vitest";

const getWorkspaceData = vi.fn();
vi.mock("./repository", () => ({ getWorkspaceData: () => getWorkspaceData() }));

const { etagMatches, isSessionScoped, parseWorkspaceChunkQuery, preferredEncoding, workspaceChunk, workspaceDataVersion } = await import("./chunks");
const { HttpError } = await import("@/server/platform/http");

/** Synthetic configuration: two global resources (one with a field contract) and the session workbook. */
function syntheticPayload(overrides: Record<string, unknown> = {}) {
  return {
    version: 1,
    resources: {
      "synthetic.alpha": { label: "Alpha" },
      "lib.navigation-access": { itemModuleKeys_1: { home: "dashboard" }, domainModuleKeys_2: {} },
      workbook: { source: "synthetic", sheets: { "12_Employees": [{ "Employee code": "E1" }], "20_Leave": [{ Type: "CL" }] } },
      ...overrides,
    },
  };
}

const query = (search: string) => parseWorkspaceChunkQuery(new URLSearchParams(search));
const decoded = async (chunk: Awaited<ReturnType<typeof workspaceChunk>>) => JSON.parse(Buffer.from(await chunk.encode("identity")).toString("utf8"));

beforeEach(() => {
  getWorkspaceData.mockReset();
  getWorkspaceData.mockResolvedValue(syntheticPayload());
});

describe("parseWorkspaceChunkQuery", () => {
  it("sorts and de-duplicates the requested names and keeps a well-formed version", () => {
    expect(query("r=synthetic.alpha,lib.navigation-access,synthetic.alpha&v=abc_DEF-1")).toEqual({ names: ["lib.navigation-access", "synthetic.alpha"], version: "abc_DEF-1" });
  });
  it("treats a missing list as the whole bundle and an unusable version as absent", () => {
    expect(query("v=not%20a%20version")).toEqual({ names: null, version: null });
  });
  it("rejects malformed resource names with 400 INVALID_RESOURCE", () => {
    for (const search of ["r=", "r=a,,b", "r=..%2Fsecrets%2Fkey", "r=a%20b"]) {
      const error = (() => {
        try {
          query(search);
        } catch (thrown) {
          return thrown;
        }
        return null;
      })();
      expect(error).toBeInstanceOf(HttpError);
      expect(error).toMatchObject({ status: 400, code: "INVALID_RESOURCE" });
    }
  });
});

describe("isSessionScoped", () => {
  it("is true for the whole bundle and for any session resource, false for global configuration", () => {
    expect(isSessionScoped({ names: null, version: null })).toBe(true);
    expect(isSessionScoped({ names: ["synthetic.alpha", "workbook"], version: null })).toBe(true);
    expect(isSessionScoped({ names: ["synthetic.alpha"], version: null })).toBe(false);
  });
});

describe("preferredEncoding", () => {
  it("prefers brotli, then gzip, honouring q=0 refusals", () => {
    expect(preferredEncoding("gzip, deflate, br, zstd")).toBe("br");
    expect(preferredEncoding("gzip;q=1.0, br;q=0")).toBe("gzip");
    expect(preferredEncoding("*")).toBe("br");
    expect(preferredEncoding("identity")).toBe("identity");
    expect(preferredEncoding(null)).toBe("identity");
  });
});

describe("etagMatches", () => {
  it("compares weakly, accepts lists and the wildcard", () => {
    expect(etagMatches('W/"abc"', 'W/"abc"')).toBe(true);
    expect(etagMatches('"abc"', 'W/"abc"')).toBe(true);
    expect(etagMatches('"x", W/"abc"', 'W/"abc"')).toBe(true);
    expect(etagMatches("*", 'W/"abc"')).toBe(true);
    expect(etagMatches('W/"abd"', 'W/"abc"')).toBe(false);
    expect(etagMatches(null, 'W/"abc"')).toBe(false);
  });
});

describe("workspaceChunk", () => {
  it("returns only the requested resources in the client envelope", async () => {
    const chunk = await workspaceChunk(query("r=synthetic.alpha"), null);
    expect(await decoded(chunk)).toEqual({ version: 1, resources: { "synthetic.alpha": { label: "Alpha" } } });
  });

  it("marks a request as current only when it names the configuration version", async () => {
    const version = await workspaceDataVersion();
    expect((await workspaceChunk(query(`r=synthetic.alpha&v=${version}`), null)).current).toBe(true);
    expect((await workspaceChunk(query("r=synthetic.alpha&v=older"), null)).current).toBe(false);
    expect((await workspaceChunk(query("r=synthetic.alpha"), null)).current).toBe(false);
  });

  it("derives the version from global configuration only", async () => {
    const version = await workspaceDataVersion();
    getWorkspaceData.mockResolvedValue(syntheticPayload({ workbook: { source: "other", sheets: {} } }));
    expect(await workspaceDataVersion()).toBe(version);
    getWorkspaceData.mockResolvedValue(syntheticPayload({ "synthetic.alpha": { label: "Changed" } }));
    expect(await workspaceDataVersion()).not.toBe(version);
  });

  it("serves the session workbook for the resolved variant only, never sample rows by default", async () => {
    const sample = await decoded(await workspaceChunk(query("r=workbook"), "sample"));
    expect(sample.resources.workbook.sheets["12_Employees"]).toHaveLength(1);
    const empty = await decoded(await workspaceChunk(query("r=workbook"), "empty"));
    expect(empty.resources.workbook).toEqual({ source: null, sheets: { "12_Employees": [], "20_Leave": [] } });
    const unresolved = await decoded(await workspaceChunk(query("r=workbook"), null));
    expect(unresolved.resources.workbook.sheets["12_Employees"]).toEqual([]);
  });

  it("applies the variant to the whole bundle", async () => {
    const bundle = await decoded(await workspaceChunk(query(""), "empty"));
    expect(Object.keys(bundle.resources).sort()).toEqual(["lib.navigation-access", "synthetic.alpha", "workbook"]);
    expect(bundle.resources.workbook.sheets["20_Leave"]).toEqual([]);
  });

  it("rejects resources that do not exist with 400 INVALID_RESOURCE", async () => {
    await expect(workspaceChunk(query("r=synthetic.alpha,synthetic.missing"), null)).rejects.toMatchObject({ status: 400, code: "INVALID_RESOURCE" });
  });

  it("refuses a resource that breaks its field contract instead of serving it", async () => {
    getWorkspaceData.mockResolvedValue(syntheticPayload({ "lib.navigation-access": { itemModuleKeys_1: {} } }));
    await expect(workspaceChunk(query("r=lib.navigation-access"), null)).rejects.toMatchObject({ status: 500, code: "WORKSPACE_DATA_INVALID" });
    await expect(workspaceChunk(query("r=synthetic.alpha"), null)).resolves.toBeDefined();
  });

  it("encodes the same body in brotli and gzip under one validator", async () => {
    const chunk = await workspaceChunk(query("r=lib.navigation-access,synthetic.alpha"), null);
    const body = Buffer.from(await chunk.encode("identity")).toString("utf8");
    expect(brotliDecompressSync(await chunk.encode("br")).toString("utf8")).toBe(body);
    expect(gunzipSync(await chunk.encode("gzip")).toString("utf8")).toBe(body);
    expect(chunk.etag).toMatch(/^W\/"[A-Za-z0-9_-]+"$/);
    expect((await workspaceChunk(query("r=synthetic.alpha,lib.navigation-access"), null)).etag).toBe(chunk.etag);
  });

  it("changes the validator when the content changes", async () => {
    const before = await workspaceChunk(query("r=synthetic.alpha"), null);
    getWorkspaceData.mockResolvedValue(syntheticPayload({ "synthetic.alpha": { label: "Changed" } }));
    const after = await workspaceChunk(query("r=synthetic.alpha"), null);
    expect(after.etag).not.toBe(before.etag);
  });
});
