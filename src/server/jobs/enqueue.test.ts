import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ databaseConfigured: false, sqlClient: Object.assign(() => ({}), { transaction: async () => [] }) }));

import { enqueueKnowledgeSync } from "./enqueue";

describe("enqueueKnowledgeSync", () => {
  it("enqueues once per call and reports success", async () => {
    const enqueue = vi.fn(async () => undefined);
    expect(await enqueueKnowledgeSync("t1", "company_created", enqueue)).toBe(true);
    expect(enqueue).toHaveBeenCalledExactlyOnceWith("t1", "company_created");
  });
  it("never throws when the enqueue fails and logs a redacted event", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => undefined);
    const enqueue = vi.fn(async () => { throw new Error("connect postgres://user:pw@host/db failed"); });
    expect(await enqueueKnowledgeSync("t1", "company_created", enqueue)).toBe(false);
    const line = String(info.mock.calls[0]![0]);
    expect(line).toContain("enqueue_failed");
    expect(line).not.toContain("pw@host");
    info.mockRestore();
  });
});
