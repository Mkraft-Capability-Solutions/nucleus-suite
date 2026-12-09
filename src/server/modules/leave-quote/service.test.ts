import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";
import type { QuoteFacts } from "./repository";

const EMP = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";

const repo = vi.hoisted(() => ({ readQuoteFacts: vi.fn(), readUpcomingHolidays: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("./repository", () => repo);
vi.mock("@/server/leave/workspace", async () => {
  const { HttpError } = await vi.importActual<typeof import("@/server/platform/http")>("@/server/platform/http");
  return {
    resolveEmployee: async (_access: Access, id: string) => ({ id, employeeCode: "E1", name: "Test Person", department: null, designationLevel: 1, hasBirthDate: true }),
    assertMayActFor: (access: Access, employeeId: string) => {
      if (access.context.employeeId === employeeId || access.context.permissions.includes("leave.approve")) return;
      throw new HttpError({ status: 403, code: "FORBIDDEN", message: "You can only manage your own leave." });
    },
  };
});
vi.mock("@/server/platform/access", async () => {
  const { HttpError } = await vi.importActual<typeof import("@/server/platform/http")>("@/server/platform/http");
  return {
    enforce: (context: { permissions: string[] }, action: string) => {
      if (!context.permissions.includes(action)) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "denied" });
    },
  };
});

const { quoteLeave, upcomingHolidays, UPCOMING_HOLIDAY_LIMIT, UPCOMING_HOLIDAY_WINDOW_DAYS } = await import("./service");

function accessWith(permissions: string[], employeeId: string | null = EMP): Access {
  return { tenantId: "t-1", context: { actorUserId: "u-1", membershipId: "m-1", tenantId: "t-1", employeeId, permissions, roles: [] } } as unknown as Access;
}

const credit = (days: number) => ({ transactionType: "credit", days });

function facts(patch: Partial<QuoteFacts> = {}): QuoteFacts {
  return {
    workWeek: "mon_fri",
    timezone: "Asia/Kolkata",
    holidays: [],
    policy: { code: "CL-2026", configuration: {} },
    overlaps: [],
    ledger: [credit(5)],
    pendingDays: 0,
    ...patch,
  };
}

// Mon 7 – Fri 11 December 2026; "now" is Mon 30 November 2026 in India.
const query = { employeeId: EMP, leaveType: "CL", startsOn: "2026-12-07", endsOn: "2026-12-11" };
const NOW = new Date("2026-11-30T06:00:00Z");
const codes = (quote: { issues: Array<{ code: string; severity: string }> }) => quote.issues.map((issue) => `${issue.code}:${issue.severity}`);

describe("quoteLeave", () => {
  beforeEach(() => repo.readQuoteFacts.mockReset());

  it("charges working days and shows the balance before and after", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts({ ledger: [credit(8)], pendingDays: 1 }));
    const quote = await quoteLeave(accessWith(["leave.read"]), query, NOW);
    expect(quote.chargeableDays).toBe(5);
    expect(quote.balance).toEqual({ tracked: true, available: 7, after: 2 });
    expect(quote.issues).toEqual([]);
  });

  it("blocks a request the balance cannot cover", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts({ ledger: [credit(3)] }));
    const quote = await quoteLeave(accessWith(["leave.read"]), query, NOW);
    expect(codes(quote)).toContain("insufficient_balance:block");
    expect(quote.balance.after).toBe(-2);
  });

  it("only warns when the leave type allows a negative balance within its limit", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts({ ledger: [credit(3)], policy: { code: null, configuration: { allow_negative: true, negative_limit: 2 } } }));
    expect(codes(await quoteLeave(accessWith(["leave.read"]), query, NOW))).toContain("negative_balance_allowed:warn");
  });

  it("checks the applicant's own day count against the balance and says it differs from the calendar", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts({ ledger: [credit(4)] }));
    const quote = await quoteLeave(accessWith(["leave.read"]), { ...query, days: 3 }, NOW);
    expect(quote.chargeableDays).toBe(5);
    expect(quote.requestedDays).toBe(3);
    expect(quote.balance).toEqual({ tracked: true, available: 4, after: 1 });
    expect(codes(quote)).toEqual(["manual_days:info"]);
    expect(quote.issues[0]?.params).toEqual({ days: 5 });
  });

  it("blocks once the balance would fall past the leave type's negative limit", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts({ ledger: [credit(1)], policy: { code: null, configuration: { allow_negative: "yes", negative_limit: 2 } } }));
    expect(codes(await quoteLeave(accessWith(["leave.read"]), query, NOW))).toContain("insufficient_balance:block");
  });

  it("blocks dates that overlap a live request", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts({ overlaps: [{ id: "r1", leave_type: "EL", starts_on: "2026-12-10", ends_on: "2026-12-12", status: "pending_approval" }] }));
    const quote = await quoteLeave(accessWith(["leave.read"]), query, NOW);
    expect(codes(quote)).toContain("overlap:block");
    expect(quote.overlaps[0]).toMatchObject({ leaveType: "EL", startsOn: "2026-12-10" });
  });

  it("applies the leave type's sandwich rule, half-day, notice and document rules", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts({ ledger: [credit(20)], policy: { code: "EL", configuration: { sandwich_rule: "include_rest_days", advance_notice_days: "14", document_after_days: 2 } } }));
    const friToMon = await quoteLeave(accessWith(["leave.read"]), { ...query, startsOn: "2026-12-11", endsOn: "2026-12-14" }, NOW);
    expect(friToMon.chargeableDays).toBe(4);
    expect(codes(friToMon)).toEqual(["advance_notice:warn", "document_required:info", "sandwich_applied:info"]);

    repo.readQuoteFacts.mockResolvedValue(facts({ policy: { code: null, configuration: { allow_half_day: "No" } } }));
    const half = await quoteLeave(accessWith(["leave.read"]), { ...query, endsOn: "2026-12-07", halfDaySession: "first_half" }, NOW);
    expect(half.chargeableDays).toBe(0.5);
    expect(codes(half)).toContain("half_day_not_allowed:block");
  });

  it("says so when the company has no work week instead of guessing weekly offs", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts({ workWeek: null, ledger: [credit(10)] }));
    const quote = await quoteLeave(accessWith(["leave.read"]), { ...query, startsOn: "2026-12-11", endsOn: "2026-12-14" }, NOW);
    expect(quote.chargeableDays).toBe(4);
    expect(codes(quote)).toContain("work_week_not_configured:warn");
  });

  it("rejects quoting another employee's leave without the right to act for them", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts());
    await expect(quoteLeave(accessWith(["leave.read"]), { ...query, employeeId: OTHER }, NOW)).rejects.toMatchObject({ status: 403 });
    expect(repo.readQuoteFacts).not.toHaveBeenCalled();
  });

  it("maps a malformed span to a field error", async () => {
    repo.readQuoteFacts.mockResolvedValue(facts());
    await expect(quoteLeave(accessWith(["leave.read"]), { ...query, startsOn: "2026-12-11", endsOn: "2026-12-07" }, NOW)).rejects.toMatchObject({ status: 422, details: [{ field: "endsOn", issue: "ends_before_start" }] });
  });
});

describe("upcomingHolidays", () => {
  beforeEach(() => repo.readUpcomingHolidays.mockReset());

  it("reads the employee's own location calendar over a bounded window", async () => {
    repo.readUpcomingHolidays.mockResolvedValue([{ date: "2026-12-25", name: "Christmas" }]);
    const rows = await upcomingHolidays(accessWith(["leave.read"]), { employeeId: EMP, from: "2026-12-09" });
    expect(rows).toEqual([{ date: "2026-12-25", name: "Christmas" }]);
    const to = new Date(Date.parse("2026-12-09T00:00:00Z") + UPCOMING_HOLIDAY_WINDOW_DAYS * 86_400_000).toISOString().slice(0, 10);
    expect(repo.readUpcomingHolidays).toHaveBeenCalledWith(expect.anything(), EMP, "2026-12-09", to, UPCOMING_HOLIDAY_LIMIT);
  });

  it("refuses another employee's calendar without the right to act for them", async () => {
    await expect(upcomingHolidays(accessWith(["leave.read"]), { employeeId: OTHER, from: "2026-12-09" })).rejects.toMatchObject({ status: 403 });
    expect(repo.readUpcomingHolidays).not.toHaveBeenCalled();
  });
});
