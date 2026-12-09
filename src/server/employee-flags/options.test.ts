import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: () => ({}) }));
vi.mock("@/server/platform/access", () => ({ enforce: vi.fn(), recordAudit: vi.fn(), tenantTx: vi.fn() }));
vi.mock("@/server/entitlements/service", () => ({ isEntitled: vi.fn() }));
vi.mock("@/server/dashboards/query", () => ({ organisationContext: vi.fn() }));

const { codeOptions } = await import("@/server/employee-flags/service");

describe("flag filter options", () => {
  it("offers each stored code once, labelled with its master name and sorted by that name", () => {
    expect(codeOptions([["LOC-PUN", "Pune"], ["LOC-BLR", "Bengaluru"], ["LOC-PUN", "Pune"], [null, null]])).toEqual([
      { value: "LOC-BLR", label: "Bengaluru" },
      { value: "LOC-PUN", label: "Pune" },
    ]);
  });

  it("labels a value with no master name by the stored value", () => {
    expect(codeOptions([["Sales", null]])).toEqual([{ value: "Sales", label: "Sales" }]);
  });
});
