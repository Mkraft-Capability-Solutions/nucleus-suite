import { brotliDecompressSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessionUserId = vi.fn();
const sampleDataVariant = vi.fn();
const getWorkspaceData = vi.fn();

vi.mock("@/server/identity/tenant-context", () => {
  class IdentityError extends Error {
    constructor(message: string, readonly status: number, readonly reason: string) {
      super(message);
    }
  }
  return { IdentityError, sessionUserId: (...args: unknown[]) => sessionUserId(...args) };
});
vi.mock("@/server/workspace/repository", () => ({ getWorkspaceData: () => getWorkspaceData() }));
vi.mock("@/server/workspace/sample-data", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/workspace/sample-data")>()),
  sampleDataVariant: (...args: unknown[]) => sampleDataVariant(...args),
}));

const { GET } = await import("./route");
const { IdentityError } = await import("@/server/identity/tenant-context");
const { workspaceDataVersion } = await import("@/server/workspace/chunks");

/** Synthetic configuration only: one global resource and the session workbook. */
const payload = {
  version: 1,
  resources: {
    "synthetic.alpha": { label: "Alpha" },
    workbook: { source: "synthetic", sheets: { "12_Employees": [{ "Employee code": "E1" }] } },
  },
};

const get = (search: string, headers: Record<string, string> = {}) => GET(new Request(`http://localhost/api/workspace-data${search}`, { headers }));
const json = async (response: Response) => JSON.parse(response.headers.get("content-encoding") === "br" ? brotliDecompressSync(Buffer.from(await response.arrayBuffer())).toString("utf8") : await response.text());

beforeEach(() => {
  for (const mock of [sessionUserId, sampleDataVariant, getWorkspaceData]) mock.mockReset();
  sessionUserId.mockResolvedValue("user-1");
  sampleDataVariant.mockResolvedValue("empty");
  getWorkspaceData.mockResolvedValue(payload);
});
afterEach(() => vi.unstubAllEnvs());

describe("GET /api/workspace-data", () => {
  it("refuses a caller without a session and reads no configuration", async () => {
    sessionUserId.mockRejectedValue(new IdentityError("Authentication required", 401, "unauthenticated"));
    for (const search of ["?r=synthetic.alpha", "?r=workbook", ""]) {
      const response = await get(search);
      expect(response.status).toBe(401);
      expect((await response.json()).error.code).toBe("UNAUTHORIZED");
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
    expect(getWorkspaceData).not.toHaveBeenCalled();
    expect(sampleDataVariant).not.toHaveBeenCalled();
  });

  it("answers 503 SERVICE_UNAVAILABLE when identity storage is unavailable", async () => {
    sessionUserId.mockRejectedValue(new IdentityError("Identity storage is not configured", 503, "unavailable"));
    const response = await get("?r=synthetic.alpha");
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("SERVICE_UNAVAILABLE");
  });

  it("keeps the workspace switch ahead of everything for signed-in callers too", async () => {
    vi.stubEnv("DEMO_AUTH_ENABLED", "false");
    const response = await get("?r=synthetic.alpha");
    expect(response.status).toBe(503);
    expect((await response.json()).error.code).toBe("WORKSPACE_DISABLED");
  });

  it("serves global configuration by its current version as immutable, compressed and not per session", async () => {
    const version = await workspaceDataVersion();
    const response = await get(`?r=synthetic.alpha&v=${version}`, { "accept-encoding": "gzip, br" });
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(response.headers.get("content-encoding")).toBe("br");
    expect(response.headers.get("vary")).toBe("Accept-Encoding");
    expect(await json(response)).toEqual({ version: 1, resources: { "synthetic.alpha": { label: "Alpha" } } });
    expect(sampleDataVariant).not.toHaveBeenCalled();
  });

  it("revalidates global configuration requested by another version", async () => {
    const response = await get("?r=synthetic.alpha&v=older");
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(await json(response)).toEqual({ version: 1, resources: { "synthetic.alpha": { label: "Alpha" } } });
  });

  it("builds the workbook for the session's organisation only and never caches it as immutable", async () => {
    const version = await workspaceDataVersion();
    const empty = await get(`?r=workbook&v=${version}`);
    expect(sampleDataVariant).toHaveBeenCalledTimes(1);
    expect(empty.headers.get("cache-control")).toBe("private, no-cache");
    expect(empty.headers.get("vary")).toBe("Cookie, Accept-Encoding");
    expect((await json(empty)).resources.workbook).toEqual({ source: null, sheets: { "12_Employees": [] } });

    sampleDataVariant.mockResolvedValue("sample");
    const sample = await get("?r=workbook");
    expect((await json(sample)).resources.workbook.sheets["12_Employees"]).toHaveLength(1);
    expect(sample.headers.get("etag")).not.toBe(empty.headers.get("etag"));
  });

  it("answers 304 without a body when the validator still matches", async () => {
    const first = await get("?r=synthetic.alpha");
    const etag = first.headers.get("etag") ?? "";
    const again = await get("?r=synthetic.alpha", { "if-none-match": etag });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(again.headers.get("etag")).toBe(etag);
  });

  it("rejects unknown resources with 400 INVALID_RESOURCE", async () => {
    const response = await get("?r=synthetic.alpha,synthetic.missing");
    expect(response.status).toBe(400);
    expect((await response.json()).error.code).toBe("INVALID_RESOURCE");
  });
});
