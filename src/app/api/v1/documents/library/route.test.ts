import { beforeEach, describe, expect, it, vi } from "vitest";

const access = { tenantId: "t", context: {} };
const check = vi.fn();
const store = vi.fn();
const upload = vi.fn();
vi.mock("@/server/platform/access", () => ({ requireAccess: async () => access, checkIdempotency: (...a: unknown[]) => check(...a), storeIdempotency: (...a: unknown[]) => store(...a) }));
vi.mock("@/server/documents/library", async () => {
  const { z } = await import("zod");
  return { uploadSchema: z.object({ employeeId: z.string() }), listFiltersSchema: z.object({}), listLibrary: vi.fn(), uploadToLibrary: (...a: unknown[]) => upload(...a) };
});

import { POST } from "./route";

const call = (headers: Record<string, string>) => POST(new Request("http://x/api/v1/documents/library", { method: "POST", headers, body: JSON.stringify({ employeeId: "e" }) }));

describe("POST /api/v1/documents/library idempotency", () => {
  beforeEach(() => { check.mockReset(); store.mockReset(); upload.mockReset(); });
  it("requires an Idempotency-Key", async () => {
    expect((await call({})).status).toBe(400);
    expect(upload).not.toHaveBeenCalled();
  });
  it("uploads once and records the key", async () => {
    check.mockResolvedValue({ outcome: "accept", responseStatus: null, responseLocator: null });
    upload.mockResolvedValue({ id: "doc-1" });
    expect((await call({ "idempotency-key": "k1" })).status).toBe(201);
    expect(store).toHaveBeenCalledWith(access, "documents.library_upload", "k1", expect.any(String), 201, "doc-1");
  });
  it("replays a retry without uploading again", async () => {
    check.mockResolvedValue({ outcome: "replay", responseStatus: 201, responseLocator: "doc-1" });
    const response = await call({ "idempotency-key": "k1" });
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ id: "doc-1", replayed: true });
    expect(upload).not.toHaveBeenCalled();
  });
  it("rejects a reused key with a different payload", async () => {
    check.mockResolvedValue({ outcome: "conflict", responseStatus: null, responseLocator: null });
    expect((await call({ "idempotency-key": "k1" })).status).toBe(409);
    expect(upload).not.toHaveBeenCalled();
  });
});
