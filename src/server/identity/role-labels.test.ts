import { beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.fn();
vi.mock("@/lib/db", () => ({
  databaseConfigured: true,
  sqlClient: (strings: TemplateStringsArray, ...values: unknown[]) => query(strings.join("?"), values),
}));

const { composeRoleLabels, platformRoleRefs } = await import("@/server/identity/role-labels");

beforeEach(() => query.mockReset());

describe("role labels from the database", () => {
  it("returns the stored platform display name for a super admin grant", async () => {
    query.mockResolvedValue([{ code: "super_admin", name: "Platform Super Admin" }]);
    const refs = await platformRoleRefs("u1");
    expect(refs).toEqual([{ code: "super_admin", name: "Platform Super Admin" }]);
    expect(query.mock.calls[0]![0]).toContain("platform.active_role_of");
    expect(composeRoleLabels(refs, []).roleLabel).toBe("Platform Super Admin");
  });
  it("shows the tenant role name as stored, platform role first, others after", () => {
    const labels = composeRoleLabels(
      [{ code: "super_admin", name: "Super admin" }],
      [{ code: "owner", name: "Owner" }, { code: "custom_ops", name: "Ops Lead" }],
    );
    expect(labels.roleLabel).toBe("Super admin");
    expect(labels.roles.map((role) => role.name)).toEqual(["Super admin", "Ops Lead", "Owner"]);
  });
  it("uses the tenant role name for an ordinary member and null when there is none", () => {
    expect(composeRoleLabels([], [{ code: "hr-manager", name: "HR Manager" }]).roleLabel).toBe("HR Manager");
    expect(composeRoleLabels([], undefined)).toEqual({ roleLabel: null, roles: [] });
  });
});
