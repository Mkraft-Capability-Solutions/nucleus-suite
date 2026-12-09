import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/server/platform/http";

const mocks = vi.hoisted(() => ({
  requireAccess: vi.fn(), listCatalog: vi.fn(), runReport: vi.fn(), exportReport: vi.fn(), libraryState: vi.fn(), saveView: vi.fn(), removeView: vi.fn(), toggleFavourite: vi.fn(),
}));
vi.mock("@/server/platform/access", () => ({ requireAccess: mocks.requireAccess }));
vi.mock("@/server/modules/reports/service", () => ({
  listCatalog: mocks.listCatalog, runReport: mocks.runReport, exportReport: mocks.exportReport, libraryState: mocks.libraryState,
  saveView: mocks.saveView, removeView: mocks.removeView, toggleFavourite: mocks.toggleFavourite,
  localeOrDefault: (value: string | null) => value ?? "en",
}));

const { GET: catalogGet } = await import("./catalog/route");
const { POST: runPost } = await import("./[id]/run/route");
const { GET: exportGet } = await import("./[id]/export/route");
const { POST: viewPost } = await import("./views/route");
const { DELETE: viewDelete } = await import("./views/[id]/route");
const { PUT: favouritePut } = await import("./favourites/route");
const { GET: workspaceGet } = await import("./workspace/route");

const json = (url: string, method: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(`http://x${url}`, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.requireAccess.mockResolvedValue({ tenantId: "t-1", context: {} });
});

describe("GET /api/v1/reports/catalog", () => {
  it("returns the RBAC-filtered catalogue and passes the area filter", async () => {
    mocks.listCatalog.mockResolvedValue([{ id: "employee_master", domain: "people" }]);
    const response = await catalogGet(new Request("http://x/api/v1/reports/catalog?domain=people"));
    expect(response.status).toBe(200);
    expect(mocks.listCatalog).toHaveBeenCalledWith(expect.anything(), "people");
    const body = await response.json();
    expect(body.data).toEqual([{ type: "report", version: 1, id: "employee_master", domain: "people" }]);
    expect(body.meta.total).toBe(1);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("rejects an unknown area with 400 and signed-out callers with 401", async () => {
    expect((await catalogGet(new Request("http://x/api/v1/reports/catalog?domain=nope"))).status).toBe(400);
    mocks.requireAccess.mockRejectedValue(new HttpError({ status: 401, code: "UNAUTHORIZED", message: "no" }));
    expect((await catalogGet(new Request("http://x/api/v1/reports/catalog"))).status).toBe(401);
  });
});

describe("POST /api/v1/reports/{id}/run", () => {
  it("validates the body, runs the report and wraps the result", async () => {
    mocks.runReport.mockResolvedValue({ reportId: "employee_master", rows: [], total: 0, page: 1, pageSize: 25 });
    const response = await runPost(json("/api/v1/reports/employee_master/run", "POST", { filters: { department: "Plant" }, page: 2 }), params("employee_master"));
    expect(response.status).toBe(200);
    expect(mocks.runReport).toHaveBeenCalledWith(expect.anything(), "employee_master", { filters: { department: "Plant" }, page: 2, pageSize: 25 }, expect.any(String));
    expect((await response.json()).data).toMatchObject({ type: "report-run", id: "employee_master", total: 0 });
  });

  it("answers an invalid filter with 400 and field details, and a service refusal with its status", async () => {
    const bad = await runPost(json("/api/v1/reports/x/run", "POST", { filters: { period: "2026-13" } }), params("x"));
    expect(bad.status).toBe(400);
    expect((await bad.json()).error.code).toBe("VALIDATION_FAILED");
    mocks.runReport.mockRejectedValue(new HttpError({ status: 404, code: "NOT_FOUND", message: "no" }));
    expect((await runPost(json("/api/v1/reports/x/run", "POST", {}), params("x"))).status).toBe(404);
  });

  it("refuses a cross-origin write before doing anything", async () => {
    const response = await runPost(json("/api/v1/reports/x/run", "POST", {}, { "sec-fetch-site": "cross-site" }), params("x"));
    expect(response.status).toBe(403);
    expect(mocks.requireAccess).not.toHaveBeenCalled();
  });
});

describe("GET /api/v1/reports/{id}/export", () => {
  it("streams the file with a download disposition and the requested locale", async () => {
    mocks.exportReport.mockResolvedValue({ body: "a,b", contentType: "text/csv; charset=utf-8", fileName: "employee_master-2026-12-09.csv", extension: "csv" });
    const filters = encodeURIComponent(JSON.stringify({ department: "Plant" }));
    const response = await exportGet(new Request(`http://x/api/v1/reports/employee_master/export?format=csv&locale=fr&filters=${filters}`), params("employee_master"));
    expect(response.status).toBe(200);
    expect(mocks.exportReport).toHaveBeenCalledWith(expect.anything(), "employee_master", "csv", { department: "Plant" }, "fr", expect.any(String));
    expect(response.headers.get("content-disposition")).toBe('attachment; filename="employee_master-2026-12-09.csv"');
    expect(await response.text()).toBe("a,b");
  });

  it("rejects an unsupported format and malformed filters", async () => {
    expect((await exportGet(new Request("http://x/api/v1/reports/a/export?format=docx"), params("a"))).status).toBe(400);
    expect((await exportGet(new Request("http://x/api/v1/reports/a/export?format=csv&filters=%7Bnot-json"), params("a"))).status).toBe(400);
    expect((await exportGet(new Request(`http://x/api/v1/reports/a/export?format=csv&filters=${encodeURIComponent('{"bogus":1}')}`), params("a"))).status).toBe(400);
    expect(mocks.exportReport).not.toHaveBeenCalled();
  });

  it("passes a too-large refusal through as 422", async () => {
    mocks.exportReport.mockRejectedValue(new HttpError({ status: 422, code: "EXPORT_TOO_LARGE", message: "big" }));
    expect((await exportGet(new Request("http://x/api/v1/reports/a/export?format=xlsx"), params("a"))).status).toBe(422);
  });
});

describe("saved views, favourites and workspace state", () => {
  it("saves and deletes a view, validating the name and the id", async () => {
    mocks.saveView.mockResolvedValue({ id: "11111111-1111-4111-8111-111111111111", reportId: "employee_master", name: "Plant", filters: {}, updatedAt: "2026-12-09T00:00:00.000Z" });
    const saved = await viewPost(json("/api/v1/reports/views", "POST", { reportId: "employee_master", name: "Plant", filters: {} }));
    expect(saved.status).toBe(200);
    expect((await saved.json()).data).toMatchObject({ type: "report-view", name: "Plant" });
    expect((await viewPost(json("/api/v1/reports/views", "POST", { reportId: "employee_master", name: " ", filters: {} }))).status).toBe(400);

    mocks.removeView.mockResolvedValue(undefined);
    expect((await viewDelete(json("/api/v1/reports/views/x", "DELETE", undefined), params("11111111-1111-4111-8111-111111111111"))).status).toBe(204);
    expect((await viewDelete(json("/api/v1/reports/views/x", "DELETE", undefined), params("not-a-uuid"))).status).toBe(404);
    expect(mocks.removeView).toHaveBeenCalledTimes(1);
  });

  it("sets a favourite and returns the caller's workspace state", async () => {
    const response = await favouritePut(json("/api/v1/reports/favourites", "PUT", { reportId: "employee_master", favourite: true }));
    expect(response.status).toBe(200);
    expect(mocks.toggleFavourite).toHaveBeenCalledWith(expect.anything(), "employee_master", true);
    expect((await favouritePut(json("/api/v1/reports/favourites", "PUT", { reportId: "employee_master" }))).status).toBe(400);

    mocks.libraryState.mockResolvedValue({ recentRuns: [], savedViews: [], lookups: { legalEntities: [], departments: [], locations: [] } });
    const state = await workspaceGet(new Request("http://x/api/v1/reports/workspace"));
    expect((await state.json()).data).toMatchObject({ recentRuns: [], savedViews: [] });
  });
});
