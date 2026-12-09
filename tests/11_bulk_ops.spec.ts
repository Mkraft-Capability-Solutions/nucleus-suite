import fs from "node:fs";
import path from "node:path";
import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import { REPO_ROOT, bodyOf, getJson, postJson, roleFromProject, roleReady, runId } from "./support/nucleus";

/**
 * Bulk import / export coverage (HR admin project only).
 * Imports: POST /api/v1/bulk-import (JSON records, dryRun) and /api/v1/people/import-preview; sample templates are
 * generated client-side by src/components/Workspace/DataImportModal.js, so their headers are read from that source.
 * Exports: /api/v1/exports job flow (csv/json), /api/v1/audit/export (CSV download), /api/v1/compliance/gl-dispatch/:id/export.
 * Writes are limited to dry runs and export jobs unless NUCLEUS_BULK_APPLY=1.
 */
const RUN = runId();
const VERCEL_LIMIT = Math.floor(4.5 * 1024 * 1024);
const APPLY = process.env.NUCLEUS_BULK_APPLY === "1";

test.describe.configure({ mode: "serial" });
test.beforeEach(({}, testInfo) => {
  test.skip(roleFromProject(testInfo.project.name) !== "HRADMIN", "bulk ops run only in the hradmin project");
  test.skip(!roleReady("HRADMIN"), "HRADMIN credentials not provided or sign-in failed");
});

/** Sample templates as the UI ships them: { typeKey: csv content }. */
function uiTemplates(): Record<string, string> {
  const source = fs.readFileSync(path.join(REPO_ROOT, "src", "components", "Workspace", "DataImportModal.js"), "utf8");
  const out: Record<string, string> = {};
  for (const match of source.matchAll(/(\w+):\s*\{\s*filename:\s*'[^']+',\s*content:\s*'([^']+)'/g)) {
    if (match[1] && match[2]) out[match[1]] = match[2].replace(/\\n/g, "\n");
  }
  return out;
}

/** Minimal RFC 4180 parser (quotes, escaped quotes, CRLF). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const input = text.replace(/^﻿/, "");
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"' && input[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && input[i + 1] === "\n") i += 1;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c !== ""));
}

const csvToRecords = (csv: string): Array<Record<string, string>> => {
  const [header, ...rows] = parseCsv(csv);
  return rows.map((r) => Object.fromEntries((header ?? []).map((h, i) => [h, r[i] ?? ""])));
};

/** Cells that a spreadsheet would execute: starts with = + - @ (tab/CR too) and is not a plain number. */
function injectableCells(rows: string[][]): string[] {
  return rows.flat().filter((cell) => /^[=+\-@\t\r]/.test(cell) && !/^[-+]?\d+(\.\d+)?$/.test(cell));
}

async function expectClean4xx(response: APIResponse, label: string): Promise<Record<string, unknown>> {
  const body = await bodyOf(response);
  expect(response.status(), `${label}: ${JSON.stringify(body).slice(0, 300)}`).toBeGreaterThanOrEqual(400);
  expect(response.status(), `${label} must not be a server error`).toBeLessThan(500);
  expect(JSON.stringify(body), `${label} explains the error`).toMatch(/message|title|detail|error/i);
  return body;
}

type ImportReport = { rows: number; accepted: number; rejected: number; details: Array<{ row: number; outcome: string; reason: string | null }> };
const importReport = (body: Record<string, unknown>): ImportReport => (body.data ?? {}) as ImportReport;

const BULK_TYPES: Array<{ id: string; type: string; template: string }> = [
  { id: "001", type: "employee", template: "employee" },
  { id: "002", type: "biometric", template: "biometric" },
  { id: "003", type: "leave", template: "leave" },
  { id: "004", type: "candidates", template: "candidates" },
];

test("NS-BLK-000 UI sample templates expose headers for every import type", () => {
  const templates = uiTemplates();
  for (const { template } of BULK_TYPES) {
    const header = parseCsv(templates[template] ?? "")[0] ?? [];
    expect(header.length, `${template} template header`).toBeGreaterThan(1);
    expect(new Set(header).size, `${template} header has no duplicates`).toBe(header.length);
  }
});

for (const { id, type, template } of BULK_TYPES) {
  test(`NS-BLK-${id}a bulk-import ${type}: valid template file (dry run) is accepted per row`, async ({ request }) => {
    const records = csvToRecords(uiTemplates()[template] ?? "");
    expect(records.length).toBeGreaterThan(0);
    const response = await postJson(request, "/api/v1/bulk-import", { importType: type, records, fileName: `${RUN}-${type}.csv`, dryRun: true });
    const body = await bodyOf(response);
    expect(response.status(), JSON.stringify(body).slice(0, 300)).toBe(200);
    const report = importReport(body);
    expect(report.rows).toBe(records.length);
    expect(report.details).toHaveLength(records.length);
    for (const detail of report.details) expect(["valid", "rejected"]).toContain(detail.outcome);
  });

  test(`NS-BLK-${id}b bulk-import ${type}: invalid rows report row-level errors`, async ({ request }) => {
    const records = [{ ...(csvToRecords(uiTemplates()[template] ?? "")[0] ?? {}) }, { junk: "x" }, { name: "", email: "not-an-email", days: "abc", date: "31-31-2026" }];
    const response = await postJson(request, "/api/v1/bulk-import", { importType: type, records, dryRun: true });
    const body = await bodyOf(response);
    expect(response.status(), JSON.stringify(body).slice(0, 300)).toBe(200);
    const report = importReport(body);
    const rejected = report.details.filter((detail) => detail.outcome === "rejected");
    expect(rejected.length, "bad rows rejected").toBeGreaterThanOrEqual(2);
    for (const detail of rejected) {
      expect(detail.row, "row number").toBeGreaterThan(0);
      expect(detail.reason, `row ${detail.row} reason`).toBeTruthy();
    }
  });

  test(`NS-BLK-${id}c bulk-import ${type}: wrong headers are refused or rejected with a message`, async ({ request }) => {
    const records = [{ Foo: "1", Bar: "2" }, { Foo: "3", Bar: "4" }];
    const response = await postJson(request, "/api/v1/bulk-import", { importType: type, records, dryRun: true });
    if (response.status() >= 400) {
      await expectClean4xx(response, "wrong headers");
      return;
    }
    const report = importReport(await bodyOf(response));
    expect(report.accepted, "no row with unknown headers is accepted").toBe(0);
    for (const detail of report.details) expect(detail.reason).toBeTruthy();
  });
}

test("NS-BLK-005 bulk-import: unknown import type and empty file are 4xx", async ({ request }) => {
  await expectClean4xx(await postJson(request, "/api/v1/bulk-import", { importType: "payroll-magic", records: [{ a: 1 }], dryRun: true }), "unknown type");
  await expectClean4xx(await postJson(request, "/api/v1/bulk-import", { importType: "employee", records: [], dryRun: true }), "empty file");
  await expectClean4xx(await postJson(request, "/api/v1/bulk-import", { importType: "employee", records: Array.from({ length: 501 }, (_, i) => ({ employeeCode: `X${i}` })), dryRun: true }), "over row cap");
});

/** JSON body of `targetBytes` built from 400 padded employee rows (under the 500-row cap). */
function paddedPayload(targetBytes: number): string {
  const rows = 400;
  const skeleton = JSON.stringify({ importType: "employee", dryRun: true, fileName: `${RUN}-size.csv`, records: Array.from({ length: rows }, (_, i) => ({ employeeCode: `${RUN}-${i}`, firstName: "Size", lastName: "Probe", department: "QA", note: "" })) });
  const pad = Math.max(0, Math.floor((targetBytes - skeleton.length) / rows));
  const body = JSON.stringify({ importType: "employee", dryRun: true, fileName: `${RUN}-size.csv`, records: Array.from({ length: rows }, (_, i) => ({ employeeCode: `${RUN}-${i}`, firstName: "Size", lastName: "Probe", department: "QA", note: "x".repeat(pad) })) });
  return body;
}

async function postRaw(request: APIRequestContext, url: string, body: string): Promise<APIResponse> {
  return request.post(url, { data: body, headers: { "Content-Type": "application/json", Origin: process.env.NUCLEUS_BASE_URL || "http://localhost:9000", "Sec-Fetch-Site": "same-origin", "Idempotency-Key": `${RUN}-${body.length}` }, failOnStatusCode: false, timeout: 60_000 });
}

test("NS-BLK-006 bulk-import: file just under 4.5 MB is handled without a server error", async ({ request }) => {
  const body = paddedPayload(VERCEL_LIMIT - 64 * 1024);
  expect(body.length).toBeLessThan(VERCEL_LIMIT);
  const response = await postRaw(request, "/api/v1/bulk-import", body);
  expect(response.status(), `status ${response.status()}`).toBeLessThan(500);
});

test("NS-BLK-007 bulk-import: file just over 4.5 MB gets a clean 413/400, not 500", async ({ request }) => {
  const body = paddedPayload(VERCEL_LIMIT + 64 * 1024);
  expect(body.length).toBeGreaterThan(VERCEL_LIMIT);
  const response = await postRaw(request, "/api/v1/bulk-import", body);
  expect(response.status(), `status ${response.status()}`).toBeLessThan(500);
  expect([400, 413, 422]).toContain(response.status());
});

test("NS-BLK-008 people import-preview: valid rows reconcile, wrong headers are 400 with field details", async ({ request }) => {
  const valid = await postJson(request, "/api/v1/people/import-preview", { rows: [{ employeeCode: `${RUN}-P1`, firstName: "Preview", lastName: "Row", department: "QA", workEmail: `${RUN.toLowerCase()}.p1@example.test` }] });
  const validBody = await bodyOf(valid);
  expect(valid.status(), JSON.stringify(validBody).slice(0, 300)).toBe(200);
  const wrong = await expectClean4xx(await postJson(request, "/api/v1/people/import-preview", { rows: [{ StaffCode: "A", Name: "B" }] }), "preview wrong headers");
  expect(JSON.stringify(wrong)).toMatch(/employeeCode|firstName|department/);
  const invalid = await expectClean4xx(await postJson(request, "/api/v1/people/import-preview", { rows: [{ employeeCode: "", firstName: "A", lastName: "B", department: "C", workEmail: "bad" }] }), "preview invalid row");
  expect(JSON.stringify(invalid)).toMatch(/rows\.0\./);
});

test("NS-BLK-009 people import-apply: applies a run-tagged row (opt-in) and needs an Idempotency-Key", async ({ request }) => {
  const plan = { rows: [{ employeeCode: `${RUN}-A1`, firstName: "Apply", lastName: "Row", department: "QA" }] };
  const noKey = await request.post("/api/v1/people/import-apply", { data: plan, headers: { Origin: process.env.NUCLEUS_BASE_URL || "http://localhost:9000" }, failOnStatusCode: false });
  await expectClean4xx(noKey, "apply without key");
  test.skip(!APPLY, "set NUCLEUS_BULK_APPLY=1 to write imported rows");
  const response = await postJson(request, "/api/v1/people/import-apply", plan, `${RUN}-apply`);
  expect([200, 201]).toContain(response.status());
});

const EXPORT_RESOURCES = ["employees", "leave-requests", "attendance-days", "payroll-lines", "loans"] as const;
let exportSeq = 10;
for (const resource of EXPORT_RESOURCES) {
  for (const format of ["csv", "json"] as const) {
    const id = String(exportSeq++).padStart(3, "0");
    test(`NS-BLK-${id} export job ${resource} as ${format}: builds, has rows and neutralises formulas`, async ({ request }) => {
      const create = await postJson(request, "/api/v1/exports", { resource, format });
      const created = await bodyOf(create);
      expect(create.status(), JSON.stringify(created).slice(0, 300)).toBe(200);
      const jobId = (created.data as { id: string }).id;
      const build = await postJson(request, `/api/v1/exports/${jobId}/build`, {});
      const built = await bodyOf(build);
      expect(build.status(), JSON.stringify(built).slice(0, 300)).toBe(200);
      const rows = Number((built.data as { rows?: number }).rows ?? 0);
      expect(rows, `${resource} has data`).toBeGreaterThan(0);
      const job = await getJson<{ data?: { attributes?: { content?: string | null; status?: string; rows?: number } } }>(request, `/api/v1/exports/${jobId}`);
      expect(job.status).toBe(200);
      const attributes = job.body?.data?.attributes;
      expect(attributes?.status).toBe("succeeded");
      const content = attributes?.content;
      test.skip(!content, "content is stored inline only for exports of <= 100 rows");
      if (format === "csv") {
        const parsed = parseCsv(content as string);
        expect(parsed.length - 1, "data rows").toBe(rows);
        expect((parsed[0] ?? []).every((cell) => cell.length > 0), "header row").toBe(true);
        expect(injectableCells(parsed.slice(1)), "formula injection").toEqual([]);
      } else {
        const parsed = JSON.parse(content as string) as unknown[];
        expect(parsed.length).toBe(rows);
      }
    });
  }
}

test("NS-BLK-020 audit export CSV: content type, filename, header, rows, formula neutralisation", async ({ request }) => {
  const response = await request.get("/api/v1/audit/export", { failOnStatusCode: false });
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toMatch(/^text\/csv/);
  expect(response.headers()["content-disposition"]).toMatch(/attachment; filename="audit_log_export_\d{4}-\d{2}-\d{2}\.csv"/);
  const rows = parseCsv(await response.text());
  expect(rows[0]?.length ?? 0, "header row").toBeGreaterThan(1);
  expect(rows.length - 1, "data rows").toBeGreaterThan(0);
  expect(injectableCells(rows.slice(1)), "formula injection").toEqual([]);
});

test("NS-BLK-021 GL dispatch exports (sap_idoc, netsuite_csv, tally_xml): type, filename, content", async ({ request }) => {
  const list = await getJson<{ data?: { batches?: Array<{ id: string }> } }>(request, "/api/v1/compliance/gl-dispatch");
  expect(list.status).toBeLessThan(500);
  const batch = list.body?.data?.batches?.[0];
  test.skip(!batch, "no GL batches in the tenant (or no payroll.accounting.read)");
  for (const format of ["sap_idoc", "netsuite_csv", "tally_xml"]) {
    const response = await request.get(`/api/v1/compliance/gl-dispatch/${(batch as { id: string }).id}/export?format=${format}`, { failOnStatusCode: false });
    expect(response.status(), format).toBe(200);
    expect(response.headers()["content-disposition"], format).toMatch(/attachment; filename="[A-Za-z0-9._-]+"/);
    const text = await response.text();
    expect(text.length, format).toBeGreaterThan(0);
    if (format === "netsuite_csv") {
      expect(response.headers()["content-type"]).toMatch(/csv/);
      const rows = parseCsv(text);
      expect(rows.length).toBeGreaterThan(1);
      expect(injectableCells(rows.slice(1)), "formula injection").toEqual([]);
    } else {
      expect(response.headers()["content-type"]).toMatch(/xml|text/);
    }
  }
  await expectClean4xx(await request.get(`/api/v1/compliance/gl-dispatch/${(batch as { id: string }).id}/export?format=pdf`, { failOnStatusCode: false }), "unknown GL format");
});
