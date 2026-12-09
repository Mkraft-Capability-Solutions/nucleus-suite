import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

const mocks = vi.hoisted(() => ({ tenantTx: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }) }));
vi.mock("@/server/platform/access", () => ({ tenantTx: mocks.tenantTx }));

const { loadUsage } = await import("./usage");

const T = "00000000-0000-4000-8000-000000000001";
const E = "00000000-0000-4000-8000-0000000000e1";
const access = { tenantId: T, context: { tenantId: T } } as unknown as Access;

beforeEach(() => mocks.tenantTx.mockReset());

describe("storage usage", () => {
  it("counts_only_versions_that_still_hold_a_file", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[{ employee_bytes: "2048", tenant_bytes: "886137" }]]);
    expect(await loadUsage(access, E)).toEqual({ employeeUsedBytes: 2048, tenantUsedBytes: 886137 });
    const statement = (mocks.tenantTx.mock.calls[0]![1] as Array<{ text: string; values: unknown[] }>)[0]!;
    // A document drawn when opened keeps size metadata from a copy that is no longer stored: it uses no quota.
    expect(statement.text).toContain("v.attributes ? 'content_base64' or v.attributes ? 'object_key'");
    expect(statement.text).toContain("not (v.attributes ? 'purged_at')");
    expect(statement.values).toEqual([E, T]);
  });

  it("reports_zero_when_nothing_is_stored", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[]]);
    expect(await loadUsage(access, E)).toEqual({ employeeUsedBytes: 0, tenantUsedBytes: 0 });
  });
});
