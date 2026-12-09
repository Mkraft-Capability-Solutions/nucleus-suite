import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SanctionedStrengthRow } from "@/server/organization/sanctioned-strength";

const requireAccess = vi.fn();
const listSanctionedStrength = vi.fn();
vi.mock("@/server/platform/access", () => ({ requireAccess: (...a: unknown[]) => requireAccess(...a) }));
vi.mock("@/server/organization/sanctioned-strength", () => ({ listSanctionedStrength: (...a: unknown[]) => listSanctionedStrength(...a) }));

import { GET } from "./route";

const row: SanctionedStrengthRow = {
  id: "11111111-1111-4111-8111-111111111111", record_code: "SS-001", organisation: "Finance", designation: "Analyst", location: "Pune",
  worker_class: null, sanctioned: 10, filled: 7, open_requisitions: 1, headroom: 3, status: "within_headroom", effective_from: null, valid_to: null, approved_by: null,
} as SanctionedStrengthRow;

describe("GET /api/v1/organization/sanctioned-strength", () => {
  beforeEach(() => {
    requireAccess.mockReset().mockResolvedValue({ tenantId: "t" });
    listSanctionedStrength.mockReset().mockResolvedValue([row]);
  });
  it("returns every field the Positions register renders, straight from the repository row", async () => {
    const response = await GET(new Request("http://x/api/v1/organization/sanctioned-strength"));
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({ record_code: "SS-001", organisation: "Finance", designation: "Analyst", sanctioned: 10, filled: 7, status: "within_headroom" });
  });
});
