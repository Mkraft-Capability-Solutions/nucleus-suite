import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const requireAccess = vi.hoisted(() => vi.fn());
const markAllReadForMembership = vi.hoisted(() => vi.fn());
vi.mock("@/server/platform/access", async (importOriginal) => ({ ...(await importOriginal<object>()), requireAccess, enforce: vi.fn() }));
vi.mock("./repository", () => ({ markAllReadForMembership }));

import { handleReadAll } from "./handler";

describe("notifications read-all handler", () => {
  beforeEach(() => vi.clearAllMocks());

  it("returns the number of notifications changed for the caller", async () => {
    requireAccess.mockResolvedValue({ tenantId: "t", context: { membershipId: "m" } });
    markAllReadForMembership.mockResolvedValue(3);
    const response = await handleReadAll(new Request("http://x/api/v1/notifications/read-all", { method: "POST" }));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ updated: 3 });
  });

  it("maps an access failure to a problem response", async () => {
    requireAccess.mockRejectedValue(new Error("boom"));
    const response = await handleReadAll(new Request("http://x/api/v1/notifications/read-all", { method: "POST" }));
    expect(response.status).toBeGreaterThanOrEqual(400);
  });
});
