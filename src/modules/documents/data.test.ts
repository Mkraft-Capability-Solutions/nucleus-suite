import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, uploadDocument } from "./data";
import { formatStorage, localizedUploadError } from "./storage-format";

const input = { employeeId: "e1", documentTypeId: "t1", title: " Passport ", file: new File(["abc"], "p.pdf", { type: "application/pdf" }) };

function stubFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }));
  return calls;
}

describe("document upload idempotency", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends the caller's Idempotency-Key header", async () => {
    const calls = stubFetch(200, { data: { id: "d1", verification: "pending" } });
    await uploadDocument(input, "key-1");
    expect((calls[0].init.headers as Record<string, string>)["Idempotency-Key"]).toBe("key-1");
  });

  it("reuses the same key when the same submit is retried", async () => {
    const calls = stubFetch(200, { data: { id: "d1", verification: "pending" } });
    await uploadDocument(input, "key-2");
    await uploadDocument(input, "key-2");
    const keys = calls.map((call) => (call.init.headers as Record<string, string>)["Idempotency-Key"]);
    expect(keys).toEqual(["key-2", "key-2"]);
  });

  it("keeps quota details on the error and localizes them with formatted sizes", async () => {
    stubFetch(413, { error: { message: "full", details: [{ issue: "employee_quota", messageKey: "errors.documents_employee_quota", used: 2 * 1024 * 1024, limit: 4 * 1024 * 1024 }] } });
    const failure = await uploadDocument(input, "key-3").catch((error: unknown) => error as ApiError);
    expect(failure).toBeInstanceOf(ApiError);
    const t = vi.fn((key: string, params?: Record<string, string | number>) => `${key}|${params?.used}|${params?.limit}`);
    expect(localizedUploadError(failure as ApiError, t, "en")).toBe(`errors.documents_employee_quota|${formatStorage(2 * 1024 * 1024, "en")}|${formatStorage(4 * 1024 * 1024, "en")}`);
  });
});
