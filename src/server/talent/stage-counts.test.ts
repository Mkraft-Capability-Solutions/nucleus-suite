import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

const mocks = vi.hoisted(() => ({ enforce: vi.fn(), tenantTx: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ sqlClient: (strings: TemplateStringsArray, ...values: unknown[]) => ({ text: strings.join("?"), values }) }));
vi.mock("@/server/platform/access", () => ({
  enforce: mocks.enforce,
  tenantTx: mocks.tenantTx,
  uuidOrNull: (value: string | null | undefined) => value ?? null,
}));

const { countApplicationsByStage } = await import("./service");

const access = { tenantId: "t-1", context: { actorUserId: "u-1", membershipId: "m-1", tenantId: "t-1", employeeId: null, permissions: [], roles: [] } } as unknown as Access;
type Statement = { text: string; values: unknown[] };

beforeEach(() => {
  mocks.enforce.mockReset();
  mocks.tenantTx.mockReset();
});

describe("countApplicationsByStage", () => {
  it("counts every application in one grouped, tenant-scoped query instead of tallying a page of the list", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[{ stage: "applied", n: 240 }, { stage: "interview", n: 170 }, { stage: "hired", n: 242 }]]);

    const counts = await countApplicationsByStage(access);

    expect(counts).toEqual({ applied: 240, interview: 170, hired: 242 });
    expect(mocks.enforce).toHaveBeenCalledWith(access.context, "employee.read", { tenantId: "t-1" });
    const [statement] = mocks.tenantTx.mock.calls[0]?.[1] as Statement[];
    expect(statement?.text).toMatch(/group by 1/);
    expect(statement?.text).not.toMatch(/limit/i);
    expect(statement?.values).toEqual(["t-1"]);
  });

  it("returns no stages when the company has no applications", async () => {
    mocks.tenantTx.mockResolvedValueOnce([[]]);
    await expect(countApplicationsByStage(access)).resolves.toEqual({});
  });
});
