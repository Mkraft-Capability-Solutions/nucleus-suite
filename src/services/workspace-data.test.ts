import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createWorkspaceDataService,
  readData,
  setWorkspaceTranslator,
  validateWorkspaceData,
  workspaceChunkRequests,
  workspaceChunkUrl,
  workspaceDataRevision,
} from "./workspace-data.mjs";

type Payload = { version: number; resources: Record<string, unknown> };
const envelope = (resources: Record<string, unknown>): Payload => ({ version: 1, resources });

afterEach(() => {
  setWorkspaceTranslator(null);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("workspace chunk URLs", () => {
  it("names a resource set canonically, whatever the order or repeats", () => {
    expect(workspaceChunkUrl(["b.two", "a.one", "b.two"], "v1")).toBe("/api/workspace-data?r=a.one,b.two&v=v1");
    expect(workspaceChunkUrl(["a.one"], null)).toBe("/api/workspace-data?r=a.one");
  });

  it("requests session resources apart from versioned global configuration", () => {
    expect(workspaceChunkRequests(["workbook", "z.last", "a.first"], "v1")).toEqual([
      { names: ["a.first", "z.last"], url: "/api/workspace-data?r=a.first,z.last&v=v1" },
      { names: ["workbook"], url: "/api/workspace-data?r=workbook" },
    ]);
    expect(workspaceChunkRequests(["workbook"], "v1")).toEqual([{ names: ["workbook"], url: "/api/workspace-data?r=workbook" }]);
  });
});

describe("validateWorkspaceData", () => {
  it("rejects another envelope format and a chunk missing an expected resource", () => {
    expect(() => validateWorkspaceData({ version: 2, resources: {} })).toThrow("unsupported data format");
    expect(() => validateWorkspaceData(envelope({ "a.one": {} }), ["a.one", "b.two"])).toThrow("incomplete resource: b.two");
    expect(validateWorkspaceData(envelope({ "a.one": {} }), ["a.one"])).toEqual(envelope({ "a.one": {} }));
  });
});

describe("createWorkspaceDataService", () => {
  it("fetches only what is missing and lets concurrent callers share one request", async () => {
    const transport = vi.fn(async (names: string[]) => envelope(Object.fromEntries(names.map((name) => [name, { name }]))));
    const service = createWorkspaceDataService(transport);
    await Promise.all([service.load(["a.one", "b.two"], "v1"), service.load(["b.two"], "v1")]);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith(["a.one", "b.two"], "v1");
    await service.load(["a.one", "c.three"], "v1");
    expect(transport).toHaveBeenLastCalledWith(["c.three"], "v1");
    expect(service.get("c.three")).toEqual({ name: "c.three" });
    expect(service.isComplete()).toBe(false);
  });

  it("forgets a failed request so the next load asks again", async () => {
    const transport = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(envelope({ "a.one": {} }));
    const service = createWorkspaceDataService(transport);
    await expect(service.load(["a.one"], "v1")).rejects.toThrow("offline");
    await service.load(["a.one"], "v1");
    expect(service.has("a.one")).toBe(true);
    expect(transport).toHaveBeenCalledTimes(2);
  });

  it("refuses a chunk that lacks a requested resource", async () => {
    const service = createWorkspaceDataService(async () => envelope({}));
    await expect(service.load(["a.one"], "v1")).rejects.toThrow("incomplete resource: a.one");
    expect(service.has("a.one")).toBe(false);
  });

  it("treats a complete snapshot as authoritative", async () => {
    const transport = vi.fn(async () => envelope({ "a.one": {} }));
    const changes = vi.fn();
    const service = createWorkspaceDataService(transport, changes);
    await service.load();
    await service.load(["b.two"], "v1");
    expect(transport).toHaveBeenCalledTimes(1);
    expect(service.isComplete()).toBe(true);
    expect(changes).toHaveBeenCalledTimes(1);
  });
});

describe("readData", () => {
  it("returns an independent copy on every read", () => {
    const first = readData("lib.navigation-access", "itemModuleKeys_1") as Record<string, unknown>;
    first.injected = "changed";
    expect(readData("lib.navigation-access", "itemModuleKeys_1")).not.toHaveProperty("injected");
  });

  it("translates through the current translator and re-translates when it changes", () => {
    const record = readData("components.Workspace.TopNav") as Record<string, unknown>;
    const field = Object.keys(record).find((key) => typeof record[key] === "string" && key !== "type") as string;
    const before = workspaceDataRevision();
    setWorkspaceTranslator((_resource: string, _key: string, raw: string) => `one:${raw}`);
    expect(workspaceDataRevision()).toBeGreaterThan(before);
    expect(readData("components.Workspace.TopNav", field)).toBe(`one:${record[field]}`);
    expect(readData("components.Workspace.TopNav", field)).toBe(`one:${record[field]}`);
    setWorkspaceTranslator((_resource: string, _key: string, raw: string) => `two:${raw}`);
    expect(readData("components.Workspace.TopNav", field)).toBe(`two:${record[field]}`);
  });

  it("fails loudly for absent resources and fields once a complete snapshot is loaded", () => {
    expect(() => readData("synthetic.absent")).toThrow("Missing workspace resource: synthetic.absent");
    expect(() => readData("lib.navigation-access", "synthetic_field")).toThrow("Missing workspace field");
  });
});

describe("browser loading", () => {
  /** A fresh copy of the module with the HTTP transport (the test setup injects a complete snapshot into the shared one). */
  async function freshModule() {
    vi.resetModules();
    return import("./workspace-data.mjs");
  }
  const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("loads the requested chunks once and serves reads from them", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) => {
      const names = decodeURIComponent(new URL(url, "http://localhost").searchParams.get("r") ?? "").split(",");
      return respond(200, envelope(Object.fromEntries(names.map((name) => [name, { label: name }]))));
    });
    vi.stubGlobal("fetch", fetchMock);
    const data = await freshModule();
    expect(data.hasWorkspaceResources(["a.one", "workbook"])).toBe(false);
    await data.loadWorkspaceResources(["a.one", "workbook"], "v1");
    await data.loadWorkspaceResources(["a.one"]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/workspace-data?r=a.one&v=v1", "/api/workspace-data?r=workbook"]);
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ credentials: "same-origin" });
    expect(data.readData("a.one", "label")).toBe("a.one");
  });

  it("reports the status and problem code of a refused chunk without retrying it", async () => {
    const fetchMock = vi.fn(async () => respond(401, { error: { code: "UNAUTHORIZED" } }));
    vi.stubGlobal("fetch", fetchMock);
    const data = await freshModule();
    await expect(data.loadWorkspaceResources(["a.one"], "v1")).rejects.toMatchObject({ status: 401, code: "UNAUTHORIZED" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("retries a chunk after a server error", async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(respond(503, { error: { code: "SERVICE_UNAVAILABLE" } }))
      .mockResolvedValueOnce(respond(200, envelope({ "a.one": { label: "A" } })));
    vi.stubGlobal("fetch", fetchMock);
    const data = await freshModule();
    const loading = data.loadWorkspaceResources(["a.one"], "v1");
    await vi.runAllTimersAsync();
    await loading;
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fills a value nobody loaded yet once the background request answers", async () => {
    const fetchMock = vi.fn(async () => respond(200, envelope({ "a.one": { items: ["x", "y"] } })));
    vi.stubGlobal("fetch", fetchMock);
    vi.stubGlobal("window", {});
    const data = await freshModule();
    const pending = data.readData("a.one", "items") as string[];
    expect(pending.length).toBe(0);
    await vi.waitFor(() => expect(data.hasWorkspaceResources(["a.one"])).toBe(true));
    expect(pending.length).toBe(2);
    expect([...pending]).toEqual(["x", "y"]);
    data.readData("a.one", "items");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
