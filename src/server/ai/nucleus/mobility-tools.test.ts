import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ tenantTx: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => {
  const sqlClient = (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values });
  sqlClient.query = (text: string, values: unknown[]) => ({ text, values });
  return { sqlClient };
});
vi.mock("@/server/platform/access", () => ({ tenantTx: mocks.tenantTx }));
vi.mock("@/server/ai/nucleus/app-knowledge", () => ({ resolveScreen: () => null }));
vi.mock("@/server/documents/library", () => ({ listLibrary: vi.fn() }));
vi.mock("@/server/organization/job-history", () => ({ getCareer: vi.fn() }));

import { expatriateSummary, passportHolders, runMobilityTool, visaList } from "@/server/ai/nucleus/mobility-tools";
import type { Access } from "@/server/platform/access";

const TENANT = "11111111-1111-4111-8111-111111111111";
const SELF = "22222222-2222-4222-8222-222222222222";
const COMPANY = "33333333-3333-4333-8333-333333333333";

function access(permissions: string[], employeeId: string | null = SELF): Access {
  return { tenantId: TENANT, context: { actorUserId: "u", membershipId: "m", tenantId: TENANT, employeeId, permissions, roles: ["employee"] } };
}
type Stmt = { text: string; values: unknown[] };
const ALL_COLUMNS = ["legal_entity_id", "is_expatriate", "home_country", "host_country", "visa_type", "visa_issuing_country", "visa_issue_date", "visa_expiry_date", "metadata"]
  .map((column_name) => ({ column_name }));
const stmt = (call: number) => mocks.tenantTx.mock.calls[call][1][0] as Stmt;
const NUMBER_COLUMNS = /visa_number|work_permit_number|passportToken'\)?\s+as|ciphertext|last4/;

beforeEach(() => vi.clearAllMocks());

describe("expatriate_summary", () => {
  it("counts international workers by country, entity and visa type, tenant- and company-scoped", async () => {
    mocks.tenantTx.mockResolvedValueOnce([ALL_COLUMNS]).mockResolvedValueOnce([[
      { home_country: "IN", host_country: "US", legal_entity: "Acme US", visa_type: "H-1B", people: 3 },
      { home_country: "IN", host_country: "AE", legal_entity: "Acme ME", visa_type: "Employment", people: 2 },
    ]]);
    const result = await expatriateSummary(access(["employee.read"]), {}, { companyId: COMPANY });
    const query = stmt(1);
    expect(query.text).toContain("e.tenant_id = $1");
    expect(query.text).toContain("e.legal_entity_id = $3::uuid");
    expect(query.values.slice(0, 3)).toEqual([TENANT, null, COMPANY]);
    expect(query.text).not.toMatch(NUMBER_COLUMNS);
    expect(result).toMatchObject({ available: true, total: 5, breakdown: { byHostCountry: { US: 3, AE: 2 } } });
    if (!result.available) throw new Error("expected data");
    expect(result.table.titleKey).toBe("volt_table_expatriates");
    expect(result.table.columns.every((c) => typeof c.labelKey === "string")).toBe(true);
  });

  it("says the platform does not record it when the columns are absent", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[{ column_name: "legal_entity_id" }]]);
    await expect(expatriateSummary(access(["employee.read"]), {})).resolves.toMatchObject({ available: false });
    expect(mocks.tenantTx).toHaveBeenCalledTimes(1);
  });

  it("limits a caller without employee.read to their own record", async () => {
    mocks.tenantTx.mockResolvedValueOnce([ALL_COLUMNS]).mockResolvedValueOnce([[]]);
    await expatriateSummary(access([]), {});
    expect(stmt(1).values[1]).toBe(SELF);
  });

  it("refuses a caller with neither employee.read nor an employee record", async () => {
    await expect(expatriateSummary(access([], null), {})).rejects.toMatchObject({ status: 403 });
    expect(mocks.tenantTx).not.toHaveBeenCalled();
  });
});

describe("visa_list", () => {
  it("filters by expiry window and country and never selects a visa number", async () => {
    mocks.tenantTx.mockResolvedValueOnce([ALL_COLUMNS]).mockResolvedValueOnce([[
      { employee: "Asha Rao (E1)", legal_entity: "Acme US", visa_type: "H-1B", issuing_country: "US", host_country: "US", issued_on: "2025-01-01", expires_on: "2026-12-01", days_left: 7, total: 1 },
    ]]);
    const result = await visaList(access(["employee.read"]), { expiringWithinDays: 30, country: "us" });
    const query = stmt(1);
    expect(query.values.slice(4)).toEqual([30, "US"]);
    expect(query.text).not.toMatch(NUMBER_COLUMNS);
    expect(result).toMatchObject({ available: true, total: 1 });
    if (!result.available) throw new Error("expected data");
    expect(Object.keys(result.table.rows[0])).not.toContain("number");
  });

  it("rejects a malformed country code", async () => {
    await expect(visaList(access(["employee.read"]), { country: "United States" })).rejects.toThrow();
  });
});

describe("passport_holders", () => {
  it("lists people with a passport on record valid beyond a date, without the passport number", async () => {
    mocks.tenantTx.mockResolvedValueOnce([ALL_COLUMNS]).mockResolvedValueOnce([[
      { employee: "Asha Rao (E1)", legal_entity: "Acme India", designation: "Engineer", department: "R&D", location: "BLR", passport_expiry: "2031-05-01", total: 1 },
    ]]);
    const result = await runMobilityTool(access(["employee.read"]), "passport_holders", { validBeyond: "2027-01-31", legalEntity: "Acme" });
    const query = stmt(1);
    expect(query.text).toContain("metadata->>'passportToken'");
    expect(query.text).not.toMatch(/passportToken'\)?\s*(::text\s*)?as\s/);
    expect(query.values[3]).toBe("Acme");
    expect(query.values[4]).toBe("2027-01-31");
    expect(result).toMatchObject({ available: true, total: 1, note: expect.stringContaining("Willingness to travel is not recorded") });
  });

  it("rejects a malformed date", async () => {
    await expect(passportHolders(access(["employee.read"]), { validBeyond: "next year" })).rejects.toThrow();
  });
});
