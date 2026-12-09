import * as XLSX from "xlsx";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";
import type { ReportColumn, ReportRow } from "@/lib/reports/types";

const mocks = vi.hoisted(() => ({
  insertRun: vi.fn(), selectFavourites: vi.fn(), selectRecentRuns: vi.fn(), selectViews: vi.fn(), selectLookups: vi.fn(),
  setFavourite: vi.fn(), upsertView: vi.fn(), deleteView: vi.fn(), source: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("./repository", () => ({
  insertRun: mocks.insertRun, selectFavourites: mocks.selectFavourites, selectRecentRuns: mocks.selectRecentRuns, selectViews: mocks.selectViews,
  selectLookups: mocks.selectLookups, setFavourite: mocks.setFavourite, upsertView: mocks.upsertView, deleteView: mocks.deleteView,
}));

const columns: ReportColumn[] = [
  { key: "employee_name", labelKey: "reports.columns.employee_name", type: "text" },
  { key: "days", labelKey: "reports.columns.days", type: "number" },
];
const definitions = [
  { id: "employee_master", domain: "people", access: { anyOf: ["employee.read"] }, filters: ["department", "search"], columns, insights: { tab: "analytics", sub: "analytics_people" }, source: mocks.source },
  { id: "wage_register", domain: "payroll", access: { anyOf: ["payroll.read"] }, filters: ["period", "department"], required: ["period"], columns, insights: null, source: mocks.source },
  { id: "attrition_register", domain: "people", access: { anyOf: ["employee.read"] }, filters: ["period"], columns: [], insights: null, source: null },
];
vi.mock("./registry", () => {
  const canSee = (definition: { access: { anyOf: string[] } }, context: { permissions: string[] }) => definition.access.anyOf.some((key) => context.permissions.includes(key));
  return {
    REPORT_REGISTRY: definitions,
    canSeeReport: canSee,
    reportFor: (access: { context: { permissions: string[] } }, id: string) => {
      const definition = definitions.find((item) => item.id === id);
      if (!definition || !canSee(definition, access.context)) throw Object.assign(new Error("not found"), { status: 404, code: "NOT_FOUND" });
      return definition;
    },
  };
});

const { exportReport, libraryState, listCatalog, localeOrDefault, normalizeFilters, removeView, runReport, saveView, toggleFavourite } = await import("./service");

const access = (permissions: string[]): Access => ({ tenantId: "tenant-a", context: { permissions, membershipId: "m-1" } } as unknown as Access);
const NOW = new Date("2026-12-09T10:00:00.000Z");
const rows = (count: number): ReportRow[] => Array.from({ length: count }, (_, index) => ({ employee_name: `Emp ${index}`, days: index }));

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.selectFavourites.mockResolvedValue(new Set(["employee_master"]));
  mocks.insertRun.mockResolvedValue(undefined);
});

describe("catalogue", () => {
  it("lists only the reports the role may open, with favourite flags and pending status", async () => {
    const hr = await listCatalog(access(["employee.read"]), null);
    expect(hr.map((entry) => [entry.id, entry.status, entry.favourite])).toEqual([["employee_master", "ready", true], ["attrition_register", "pending", false]]);
    expect(hr[0]).toMatchObject({ titleKey: "reports.catalog.employee_master.title", descriptionKey: "reports.catalog.employee_master.description", required: [], insights: { sub: "analytics_people" } });
    const payroll = await listCatalog(access(["payroll.read"]), null);
    expect(payroll.map((entry) => entry.id)).toEqual(["wage_register"]);
    expect(payroll[0]?.required).toEqual(["period"]);
  });

  it("filters by area and returns nothing for a role without access", async () => {
    expect(await listCatalog(access(["employee.read", "payroll.read"]), "payroll")).toHaveLength(1);
    expect(await listCatalog(access([]), null)).toEqual([]);
  });
});

describe("filters", () => {
  it("drops filters the report does not declare and refuses a missing required one", () => {
    expect(normalizeFilters({ filters: ["department"] }, { department: "Plant", status: "active" })).toEqual({ department: "Plant" });
    expect(() => normalizeFilters({ filters: ["period"], required: ["period"] }, {}))
      .toThrowError(expect.objectContaining({ status: 400, code: "VALIDATION_FAILED", details: [{ field: "filters.period", issue: "required" }] }));
  });
});

describe("run", () => {
  it("returns one page, passes offset and limit to the source and logs the first page once", async () => {
    mocks.source.mockResolvedValue({ rows: rows(10), total: 60, scope: "tenant" });
    const first = await runReport(access(["employee.read"]), "employee_master", { filters: { department: "Plant" }, page: 1, pageSize: 10 }, "req-1", NOW);
    expect(mocks.source).toHaveBeenCalledWith(expect.anything(), { department: "Plant" }, { limit: 10, offset: 0 });
    expect(first).toMatchObject({ reportId: "employee_master", scope: "tenant", total: 60, page: 1, pageSize: 10, generatedAt: NOW.toISOString() });
    expect(mocks.insertRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reportId: "employee_master", kind: "run", format: null, rowCount: 60, requestId: "req-1" }));

    await runReport(access(["employee.read"]), "employee_master", { filters: {}, page: 3, pageSize: 10 }, "req-2", NOW);
    expect(mocks.source).toHaveBeenLastCalledWith(expect.anything(), {}, { limit: 10, offset: 20 });
    expect(mocks.insertRun).toHaveBeenCalledTimes(1);
  });

  it("refuses a report the role cannot see, a pending report and a missing required filter without querying", async () => {
    await expect(runReport(access(["employee.read"]), "wage_register", { filters: { period: "2026-11" }, page: 1, pageSize: 25 }, "r", NOW)).rejects.toMatchObject({ status: 404 });
    await expect(runReport(access(["employee.read"]), "attrition_register", { filters: {}, page: 1, pageSize: 25 }, "r", NOW)).rejects.toMatchObject({ status: 409, code: "REPORT_NOT_AVAILABLE" });
    await expect(runReport(access(["payroll.read"]), "wage_register", { filters: {}, page: 1, pageSize: 25 }, "r", NOW)).rejects.toMatchObject({ status: 400, code: "VALIDATION_FAILED" });
    expect(mocks.source).not.toHaveBeenCalled();
    expect(mocks.insertRun).not.toHaveBeenCalled();
  });

  it("does not log a run when the source fails", async () => {
    mocks.source.mockRejectedValue(Object.assign(new Error("forbidden"), { status: 403 }));
    await expect(runReport(access(["employee.read"]), "employee_master", { filters: {}, page: 1, pageSize: 25 }, "r", NOW)).rejects.toMatchObject({ status: 403 });
    expect(mocks.insertRun).not.toHaveBeenCalled();
  });
});

describe("export", () => {
  it("renders CSV with the caller's locale headers and logs an export run", async () => {
    mocks.source.mockResolvedValue({ rows: [{ employee_name: "Asha", days: 2 }], total: 1, scope: "tenant" });
    const file = await exportReport(access(["employee.read"]), "employee_master", "csv", { department: "Plant" }, "fr", "req-9", NOW);
    expect(file.fileName).toBe("employee_master-2026-12-09.csv");
    expect(file.contentType).toContain("text/csv");
    const text = String(file.body).replace(/^﻿/, "").split("\r\n");
    expect(text[0]).toBe('"Employé","Jours"');
    expect(text[1]).toBe('"Asha",2');
    expect(mocks.source).toHaveBeenCalledWith(expect.anything(), { department: "Plant" }, { limit: 5001, offset: 0 });
    expect(mocks.insertRun).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ reportId: "employee_master", kind: "export", format: "csv", rowCount: 1 }));
  });

  it("renders XLSX and PDF files", async () => {
    mocks.source.mockResolvedValue({ rows: rows(3), total: 3, scope: "tenant" });
    const xlsx = await exportReport(access(["employee.read"]), "employee_master", "xlsx", {}, "en", "r", NOW);
    const book = XLSX.read(xlsx.body as Uint8Array, { type: "array" });
    expect(XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0] as string] as XLSX.WorkSheet)).toHaveLength(3);
    const pdf = await exportReport(access(["employee.read"]), "employee_master", "pdf", {}, "en", "r", NOW);
    expect(Buffer.from(pdf.body as Uint8Array).subarray(0, 5).toString("latin1")).toBe("%PDF-");
    expect(pdf.fileName.endsWith(".pdf")).toBe(true);
  });

  it("refuses an export above the row limit and logs nothing", async () => {
    mocks.source.mockResolvedValue({ rows: rows(5001), total: 9000, scope: "tenant" });
    await expect(exportReport(access(["employee.read"]), "employee_master", "csv", {}, "en", "r", NOW)).rejects.toMatchObject({ status: 422, code: "EXPORT_TOO_LARGE" });
    expect(mocks.insertRun).not.toHaveBeenCalled();
  });

  it("falls back to English for an unsupported locale", () => {
    expect(localeOrDefault("xx")).toBe("en");
    expect(localeOrDefault(null)).toBe("en");
    expect(localeOrDefault("ja")).toBe("ja");
  });
});

describe("favourites, views and history", () => {
  it("sets a favourite only for a report the role can see", async () => {
    await toggleFavourite(access(["employee.read"]), "employee_master", true);
    expect(mocks.setFavourite).toHaveBeenCalledWith(expect.anything(), "employee_master", true);
    await expect(toggleFavourite(access(["employee.read"]), "wage_register", true)).rejects.toMatchObject({ status: 404 });
  });

  it("saves a view with only the declared filters", async () => {
    mocks.upsertView.mockResolvedValue({ id: "v-1", reportId: "employee_master", name: "Plant", filters: { department: "Plant" }, updatedAt: NOW.toISOString() });
    await saveView(access(["employee.read"]), { reportId: "employee_master", name: "Plant", filters: { department: "Plant", period: "2026-11" } });
    expect(mocks.upsertView).toHaveBeenCalledWith(expect.anything(), { reportId: "employee_master", name: "Plant", filters: { department: "Plant" } });
  });

  it("answers deleting somebody else's or a missing view with 404", async () => {
    mocks.deleteView.mockResolvedValue(false);
    await expect(removeView(access([]), "v-9")).rejects.toMatchObject({ status: 404, code: "NOT_FOUND" });
    mocks.deleteView.mockResolvedValue(true);
    await expect(removeView(access([]), "v-1")).resolves.toBeUndefined();
  });

  it("returns history and views only for reports the role can still see", async () => {
    const run = (reportId: string) => ({ id: reportId, reportId, kind: "run", format: null, filters: {}, rowCount: 1, createdAt: NOW.toISOString() });
    mocks.selectRecentRuns.mockResolvedValue([run("employee_master"), run("wage_register")]);
    mocks.selectViews.mockResolvedValue([{ id: "v-1", reportId: "wage_register", name: "x", filters: {}, updatedAt: NOW.toISOString() }]);
    mocks.selectLookups.mockResolvedValue({ legalEntities: [], departments: ["Plant"], locations: [] });
    const state = await libraryState(access(["employee.read"]));
    expect(state.recentRuns.map((item) => item.reportId)).toEqual(["employee_master"]);
    expect(state.savedViews).toEqual([]);
    expect(state.lookups.departments).toEqual(["Plant"]);
  });
});
