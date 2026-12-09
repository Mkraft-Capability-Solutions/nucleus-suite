import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { HttpError } from "@/server/platform/http";
import { storageLimits, s3Config } from "./config";
import { deleteVersionFile, discardFile, putVersionFile, readVersionFile } from "./files";
import { keyBelongsToTenant, objectKey } from "./keys";
import { MemoryFileStore } from "./memory-store";
import { migrateTenant, type LegacyFile } from "./migrate-core";
import { assertWithinQuota, quotaReport } from "./quota";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const D = "33333333-3333-4333-8333-333333333333";
const V = "44444444-4444-4444-8444-444444444444";
const bytes = new TextEncoder().encode("hello world");
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const limits = storageLimits({});

describe("object keys", () => {
  it("are tenant-prefixed identifiers only", () => {
    expect(objectKey(A, D, V)).toBe(`tenants/${A}/docs/${D}/${V}`);
    expect(() => objectKey(A, "../x", V)).toThrow();
  });
});

describe("tenant isolation", () => {
  it("refuses tenant B reading tenant A's key and never calls the store", async () => {
    const store = new MemoryFileStore();
    const stored = await putVersionFile(store, { tenantId: A, documentId: D, versionId: V }, bytes, "text/plain");
    const spy = vi.spyOn(store, "get");
    expect(keyBelongsToTenant(stored.object_key!, B)).toBe(false);
    await expect(readVersionFile(store, B, { object_key: stored.object_key })).rejects.toBeInstanceOf(HttpError);
    expect(spy).not.toHaveBeenCalled();
    await deleteVersionFile(store, B, { object_key: stored.object_key });
    expect(store.objects.size).toBe(1);
    expect(await readVersionFile(store, A, { object_key: stored.object_key })).toEqual(bytes);
  });
});

describe("write and read", () => {
  it("records sha256 and size, and falls back to legacy base64", async () => {
    const store = new MemoryFileStore();
    const stored = await putVersionFile(store, { tenantId: A, documentId: D, versionId: V }, bytes, "text/plain");
    expect(stored).toMatchObject({ storage_backend: "bucket", sha256: sha(bytes), size_bytes: bytes.length });
    expect(stored.content_base64).toBeUndefined();
    expect(await readVersionFile(store, A, { content_base64: Buffer.from(bytes).toString("base64") })).toEqual(bytes);
    // Missing object but a legacy copy still present: the legacy copy is served.
    expect(await readVersionFile(store, A, { object_key: objectKey(A, D, "55555555-5555-4555-8555-555555555555"), content_base64: Buffer.from(bytes).toString("base64") })).toEqual(bytes);
    expect(await readVersionFile(store, A, {})).toBeNull();
  });
  it("stores inline when no bucket is configured", async () => {
    const stored = await putVersionFile(null, { tenantId: A, documentId: D, versionId: V }, bytes, "text/plain");
    expect(stored.storage_backend).toBe("database");
    expect(stored.content_base64).toBe(Buffer.from(bytes).toString("base64"));
  });
  it("removes the orphan object when the database step fails", async () => {
    const store = new MemoryFileStore();
    const stored = await putVersionFile(store, { tenantId: A, documentId: D, versionId: V }, bytes, "text/plain");
    await discardFile(store, A, stored);
    expect(store.objects.size).toBe(0);
  });
  it("deletes the object on purge", async () => {
    const store = new MemoryFileStore();
    const stored = await putVersionFile(store, { tenantId: A, documentId: D, versionId: V }, bytes, "text/plain");
    await deleteVersionFile(store, A, { object_key: stored.object_key });
    expect(store.objects.size).toBe(0);
  });
});

describe("limits and quotas", () => {
  it("defaults to 5 MB per file and 8 MB per employee", () => {
    expect(limits.maxFileBytes).toBe(5 * 1024 * 1024);
    expect(limits.employeeQuotaBytes).toBe(8 * 1024 * 1024);
    expect(s3Config({})).toBeNull();
  });
  const issue = (fn: () => void) => { try { fn(); } catch (e) { return (e as HttpError).details?.[0]?.issue; } return null; };
  it("enforces file, employee and tenant limits", () => {
    const zero = { employeeUsedBytes: 0, tenantUsedBytes: 0 };
    expect(issue(() => assertWithinQuota(limits.maxFileBytes + 1, zero, limits))).toBe("file_too_large");
    expect(issue(() => assertWithinQuota(2 * 1024 * 1024, { employeeUsedBytes: 7 * 1024 * 1024, tenantUsedBytes: 0 }, limits))).toBe("employee_quota");
    expect(issue(() => assertWithinQuota(10, { employeeUsedBytes: 0, tenantUsedBytes: limits.tenantQuotaBytes }, limits))).toBe("tenant_quota");
    expect(issue(() => assertWithinQuota(1024, zero, limits))).toBeNull();
  });
  it("reports used / limit and the 80 % alert", () => {
    const r = quotaReport({ employeeUsedBytes: 1, tenantUsedBytes: limits.tenantQuotaBytes * 0.8 }, limits);
    expect(r.employee).toEqual({ usedBytes: 1, limitBytes: limits.employeeQuotaBytes });
    expect(r.tenant.alert).toBe(true);
  });
});

describe("migration tool core", () => {
  const legacy = (id: string, data: Uint8Array, recorded: string | null = null): LegacyFile => ({ tenantId: A, documentId: D, versionId: id, contentBase64: Buffer.from(data).toString("base64"), mime: "text/plain", sha256: recorded });
  const ports = (rows: LegacyFile[], cleared: string[]) => ({
    candidates: async (_t: string, after: string | null, limit: number) => rows.filter((r) => !cleared.includes(r.versionId) && (!after || r.versionId > after)).slice(0, limit),
    markMigrated: async (f: LegacyFile) => { cleared.push(f.versionId); },
  });
  it("dry run changes nothing", async () => {
    const store = new MemoryFileStore(); const cleared: string[] = [];
    const counts = await migrateTenant({ store, ports: ports([legacy(V, bytes)], cleared), tenantId: A, apply: false });
    expect(counts).toMatchObject({ scanned: 1, copied: 0, cleared: 0 });
    expect(store.objects.size + cleared.length).toBe(0);
  });
  it("apply copies, verifies, then clears; a bad checksum is never cleared", async () => {
    const store = new MemoryFileStore(); const cleared: string[] = [];
    const bad = "66666666-6666-4666-8666-666666666666";
    const rows = [legacy(V, bytes, sha(bytes)), legacy(bad, bytes, "deadbeef")];
    const counts = await migrateTenant({ store, ports: ports(rows, cleared), tenantId: A, apply: true, delayMs: 1, sleep: async () => {} });
    expect(counts).toEqual({ scanned: 2, copied: 1, verified: 1, cleared: 1, failed: 1 });
    expect(cleared).toEqual([V]);
    expect(store.objects.has(objectKey(A, D, V))).toBe(true);
  });
  it("does not clear when the bucket write fails, and a rerun resumes", async () => {
    const store = new MemoryFileStore(); const cleared: string[] = []; store.failNextPut = true;
    const rows = [legacy(V, bytes)];
    expect((await migrateTenant({ store, ports: ports(rows, cleared), tenantId: A, apply: true })).failed).toBe(1);
    expect(cleared).toEqual([]);
    expect((await migrateTenant({ store, ports: ports(rows, cleared), tenantId: A, apply: true })).cleared).toBe(1);
  });
});

describe("quota errors carry numbers and a localization key", () => {
  const detail = (fn: () => void) => { try { fn(); } catch (e) { return { status: (e as HttpError).status, code: (e as HttpError).code, d: (e as HttpError).details[0] }; } return null; };
  it("reports used and limit with the catalog message key", () => {
    expect(detail(() => assertWithinQuota(limits.maxFileBytes + 1, { employeeUsedBytes: 0, tenantUsedBytes: 0 }, limits)))
      .toMatchObject({ status: 413, code: "PAYLOAD_TOO_LARGE", d: { issue: "file_too_large", messageKey: "errors.documents_file_too_large", used: limits.maxFileBytes + 1, limit: limits.maxFileBytes } });
    expect(detail(() => assertWithinQuota(10, { employeeUsedBytes: limits.employeeQuotaBytes, tenantUsedBytes: 0 }, limits)))
      .toMatchObject({ code: "QUOTA_EXCEEDED", d: { issue: "employee_quota", messageKey: "errors.documents_employee_quota", used: limits.employeeQuotaBytes, limit: limits.employeeQuotaBytes } });
    expect(detail(() => assertWithinQuota(10, { employeeUsedBytes: 0, tenantUsedBytes: limits.tenantQuotaBytes }, limits)))
      .toMatchObject({ d: { issue: "tenant_quota", messageKey: "errors.documents_tenant_quota", limit: limits.tenantQuotaBytes } });
  });
});
