import { describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

vi.mock("server-only", () => ({}));
const { currentMonthRange, currentWeekMonday, employeeOrSelf } = await import("@/server/platform/query-defaults");

const withEmployee = (employeeId: string | null) => ({ tenantId: "t-1", context: { employeeId } }) as unknown as Access;

describe("self-service query defaults", () => {
  it("uses the requested employee, else the caller's own record, else null", () => {
    expect(employeeOrSelf(withEmployee("self-1"), "other-2")).toBe("other-2");
    expect(employeeOrSelf(withEmployee("self-1"), null)).toBe("self-1");
    expect(employeeOrSelf(withEmployee("self-1"), "  ")).toBe("self-1");
    expect(employeeOrSelf(withEmployee(null), undefined)).toBeNull();
  });

  it("spans the whole current month, including leap February", () => {
    expect(currentMonthRange(new Date(Date.UTC(2028, 1, 14)))).toEqual({ from: "2028-02-01", to: "2028-02-29" });
    expect(currentMonthRange(new Date(Date.UTC(2026, 11, 31)))).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });

  it("returns the Monday of the week, Sunday belonging to the week before", () => {
    expect(currentWeekMonday(new Date(Date.UTC(2026, 11, 9)))).toBe("2026-12-07");
    expect(currentWeekMonday(new Date(Date.UTC(2026, 11, 13)))).toBe("2026-12-07");
    expect(currentWeekMonday(new Date(Date.UTC(2026, 11, 7)))).toBe("2026-12-07");
  });
});
