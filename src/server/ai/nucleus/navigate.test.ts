import { describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";
import { resolveEntitlements } from "@/lib/entitlements/resolve";
import type { ResolvedEntitlements } from "@/lib/entitlements/types";

vi.mock("server-only", () => ({}));

const { navigateToPage } = await import("@/server/ai/nucleus/navigate");

const accessWith = (permissions: string[], roles: string[]): Access => ({
  tenantId: "tenant-1",
  context: { actorUserId: "user-1", membershipId: "membership-1", tenantId: "tenant-1", employeeId: "employee-1", permissions, roles },
});

// Two synthetic role permission sets: a leave approver and a payroll operator.
const leaveApprover = accessWith(["employee.read", "leave.read", "leave.approve"], ["manager"]);
const payrollOperator = accessWith(["employee.read", "payroll.read", "payroll.run"], ["payroll-admin"]);

const planAllOn = async (): Promise<ResolvedEntitlements> => {
  const resolved = resolveEntitlements([]);
  for (const entry of Object.values(resolved.entries)) entry.active = true;
  return resolved;
};
const planWithout = (key: string) => async (): Promise<ResolvedEntitlements> => {
  const resolved = await planAllOn();
  resolved.entries[key]!.active = false;
  return resolved;
};

describe("navigate_to_page", () => {
  it("allows_a_permitted_screen_and_returns_its_route_for_the_leave_approver", async () => {
    const result = await navigateToPage(leaveApprover, { target: "leave_requests" }, { loadEntitlements: planAllOn });
    expect(result).toMatchObject({ allowed: true, screenId: "core_hr/leave_requests", route: { kind: "tab", tab: "leaves" } });
    if (result.allowed === true) expect(result.navigation.sub).toBe("leave_requests");
  });

  it("denies_an_unpermitted_screen_for_the_leave_approver_with_a_localized_reason_key", async () => {
    const result = await navigateToPage(leaveApprover, { target: "payroll_runs" }, { loadEntitlements: planAllOn });
    expect(result).toMatchObject({ allowed: false, reason: "missing_permission", reasonKey: "assistant.volt_nav_denied_missing_permission" });
    if (result.allowed === false) expect(result.requiredPermissions).toEqual(expect.arrayContaining([["payroll.read"]]));
  });

  it("allows_payroll_and_denies_leave_for_the_payroll_operator", async () => {
    await expect(navigateToPage(payrollOperator, { target: "payroll_runs" }, { loadEntitlements: planAllOn })).resolves.toMatchObject({ allowed: true, screenId: "payroll_finance/payroll_runs" });
    await expect(navigateToPage(payrollOperator, { target: "core_hr/leave_requests" }, { loadEntitlements: planAllOn })).resolves.toMatchObject({ allowed: false, reason: "missing_permission" });
  });

  it("denies_a_screen_outside_the_tenant_plan_even_with_the_permission", async () => {
    const result = await navigateToPage(leaveApprover, { target: "leave_requests" }, { loadEntitlements: planWithout("leave.requests") });
    expect(result).toMatchObject({ allowed: false, reason: "not_entitled" });
  });

  it("offers_only_permitted_alternatives_when_denying", async () => {
    const result = await navigateToPage(leaveApprover, { target: "payroll_runs" }, { loadEntitlements: planAllOn });
    if (result.allowed !== false) throw new Error("expected a denial");
    for (const alternative of result.alternatives) {
      const check = await navigateToPage(leaveApprover, { target: alternative.screenId }, { loadEntitlements: planAllOn });
      expect(check.allowed, alternative.screenId).toBe(true);
    }
  });

  it("resolves_free_text_and_reports_unknown_targets", async () => {
    await expect(navigateToPage(leaveApprover, { target: "leave requests" }, { loadEntitlements: planAllOn })).resolves.toMatchObject({ allowed: true });
    await expect(navigateToPage(leaveApprover, { target: "zzqx" }, { loadEntitlements: planAllOn })).resolves.toMatchObject({ allowed: false, reason: "not_found" });
  });
});
