import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";
import { FullAccessPermissions } from "@/server/identity/full-access";
import { REPORT_DOMAINS, REPORT_FILTER_KEYS } from "@/lib/reports/types";

const mocks = vi.hoisted(() => ({
  enforce: vi.fn(),
  leaveReport: vi.fn(), loadStatutoryDues: vi.fn(), attendanceScopeKind: vi.fn(), resolveAttendanceScope: vi.fn(),
  historyRange: vi.fn(), selectAttendanceSummary: vi.fn(), selectAttendanceDays: vi.fn(), selectShiftNames: vi.fn(), activityVisibility: vi.fn(), listPayslips: vi.fn(), listWageRegister: vi.fn(),
  selectAuditTrail: vi.fn(), selectEmployeeMaster: vi.fn(), selectHeadcount: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("@/server/platform/access", () => ({ enforce: mocks.enforce }));
vi.mock("@/server/modules/leave-ops/report", () => ({ leaveReport: mocks.leaveReport }));
vi.mock("@/server/modules/statutory-dues/dues-service", () => ({ loadStatutoryDues: mocks.loadStatutoryDues }));
vi.mock("@/server/attendance/service", () => ({ attendanceScopeKind: mocks.attendanceScopeKind, resolveAttendanceScope: mocks.resolveAttendanceScope }));
vi.mock("@/server/attendance/team-history-register", () => ({ historyRange: mocks.historyRange }));
vi.mock("@/server/identity/visibility", () => ({ activityVisibility: mocks.activityVisibility }));
vi.mock("@/server/payroll/payslips", () => ({ listPayslips: mocks.listPayslips }));
vi.mock("@/server/payroll/wage-register", () => ({ listWageRegister: mocks.listWageRegister }));
vi.mock("./repository", () => ({
  selectAuditTrail: mocks.selectAuditTrail, selectEmployeeMaster: mocks.selectEmployeeMaster, selectHeadcount: mocks.selectHeadcount,
  selectAttendanceSummary: mocks.selectAttendanceSummary, selectAttendanceDays: mocks.selectAttendanceDays, selectShiftNames: mocks.selectShiftNames,
}));

const { canSeeReport, matchText, pageRows, REPORT_REGISTRY, reportExists, reportFor } = await import("./registry");

const ctx = (permissions: string[], employeeId: string | null = null) => ({ permissions, employeeId, roles: [] as string[] });
const access = (permissions: string[], employeeId: string | null = null): Access => ({ tenantId: "tenant-a", context: ctx(permissions, employeeId) } as unknown as Access);
const visibleIds = (permissions: readonly string[], employeeId: string | null = null) =>
  REPORT_REGISTRY.filter((definition) => canSeeReport(definition, { permissions, employeeId })).map((definition) => definition.id);
const PAGE = { limit: 25, offset: 0 };
const source = (id: string) => {
  const definition = REPORT_REGISTRY.find((item) => item.id === id);
  if (!definition?.source) throw new Error(`no source for ${id}`);
  return definition.source;
};

beforeEach(() => Object.values(mocks).forEach((mock) => mock.mockReset()));

describe("report registry shape", () => {
  const en = JSON.parse(readFileSync(path.join(process.cwd(), "src/locales/en/reports.json"), "utf8")) as {
    catalog: Record<string, { title: string; description: string }>; columns: Record<string, string>; filters: Record<string, string>; domains: Record<string, string>;
  };
  const overlay = JSON.parse(readFileSync(path.join(process.cwd(), "src/locales/en/interface.json"), "utf8")) as Record<string, Record<string, string> | undefined>;

  it("names an empty-result reason for every runnable report", () => {
    for (const definition of REPORT_REGISTRY.filter((item) => item.source)) expect(overlay["reports.empty"]?.[definition.id], definition.id).toBeTruthy();
  });

  it("has unique ids, known areas and a locale title and description for every report", () => {
    const ids = REPORT_REGISTRY.map((definition) => definition.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const definition of REPORT_REGISTRY) {
      expect(REPORT_DOMAINS).toContain(definition.domain);
      expect(en.catalog[definition.id]?.title, definition.id).toBeTruthy();
      expect(en.catalog[definition.id]?.description, definition.id).toBeTruthy();
      expect(en.domains[definition.domain]).toBeTruthy();
    }
    expect(Object.keys(en.catalog).sort()).toEqual([...ids].sort());
  });

  it("names a locale label for every column and every filter, and requires only declared filters", () => {
    for (const definition of REPORT_REGISTRY) {
      for (const column of definition.columns) expect(en.columns[column.key] ?? overlay["reports.columns"]?.[column.key], `${definition.id}.${column.key}`).toBeTruthy();
      for (const filter of definition.filters) {
        expect(REPORT_FILTER_KEYS).toContain(filter);
        expect(en.filters[filter]).toBeTruthy();
      }
      for (const filter of definition.required ?? []) expect(definition.filters).toContain(filter);
    }
  });

  it("lists a report as runnable only when it has a source and columns", () => {
    for (const definition of REPORT_REGISTRY) {
      if (definition.source) expect(definition.columns.length, definition.id).toBeGreaterThan(0);
      else expect(definition.columns, definition.id).toEqual([]);
    }
    expect(REPORT_REGISTRY.filter((definition) => definition.source).length).toBeGreaterThanOrEqual(10);
  });
});

describe("catalogue visibility by role", () => {
  it("shows an employee only the self-service reports", () => {
    expect(visibleIds([], "emp-1").sort()).toEqual(["leave_by_type", "leave_monthly_trend", "leave_balance", "payslip_register"].sort());
  });

  it("shows nothing to a member without a permission or an employee link", () => {
    expect(visibleIds([])).toEqual([]);
  });

  it("scopes a manager with attendance access to the time reports and an HR reader to people reports", () => {
    expect(visibleIds(["attendance.read"])).toEqual(expect.arrayContaining(["team_attendance_summary", "break_register"]));
    expect(visibleIds(["attendance.read"])).not.toContain("wage_register");
    // The talent, performance and asset entries are pending and follow the gate of the surfaces that own them today.
    expect(visibleIds(["employee.read"]).sort()).toEqual([
      "asset_register",
      "attrition_register",
      "employee_master",
      "headcount_by_department",
      "hiring_funnel",
      "performance_ratings",
    ]);
  });

  it("keeps payroll, statutory and audit behind their own permissions", () => {
    expect(visibleIds(["payroll.read"])).toEqual(expect.arrayContaining(["wage_register", "payslip_register", "salary_variance", "loan_register"]));
    expect(visibleIds(["payroll.read"])).not.toContain("statutory_dues");
    expect(visibleIds(["compliance.filing.read"])).toEqual(["statutory_dues", "pf_ecr_register", "gratuity_form_f"]);
    expect(visibleIds(["audit.read"])).toEqual(["audit_trail"]);
  });

  it("gives an owner-style full-access role every report", () => {
    expect(visibleIds(new FullAccessPermissions())).toHaveLength(REPORT_REGISTRY.length);
  });

  it("answers an unknown or forbidden report with the same 404", () => {
    expect(reportExists("employee_master")).toBe(true);
    expect(reportFor(access(["employee.read"]), "employee_master").id).toBe("employee_master");
    for (const id of ["wage_register", "no_such_report"]) {
      expect(() => reportFor(access(["employee.read"]), id)).toThrowError(expect.objectContaining({ status: 404, code: "NOT_FOUND" }));
    }
  });
});

describe("report sources", () => {
  it("pages and filters in memory", () => {
    const rows = Array.from({ length: 30 }, (_, index) => ({ department: index % 2 ? "Plant" : "Office", name: `Emp ${index}` }));
    expect(pageRows(rows, { limit: 10, offset: 25 })).toEqual({ rows: rows.slice(25), total: 30 });
    expect(matchText(rows[1] ?? {}, { department: "plant" }, { department: "department", search: ["name"] })).toBe(true);
    expect(matchText(rows[0] ?? {}, { department: "plant" }, { department: "department", search: ["name"] })).toBe(false);
    expect(matchText(rows[2] ?? {}, { search: "EMP 2" }, { search: ["name"] })).toBe(true);
  });

  it("runs the employee master over the employees the caller may see, organisation-wide for tenant roles", async () => {
    mocks.attendanceScopeKind.mockReturnValue("tenant");
    mocks.activityVisibility.mockResolvedValue({ employeeIds: ["e1", "e2"] });
    mocks.selectEmployeeMaster.mockResolvedValue({ rows: [{ employee_code: "E1" }], total: 1 });
    const result = await source("employee_master")(access(["employee.read"]), { department: "Plant" }, PAGE);
    expect(mocks.enforce).toHaveBeenCalledWith(expect.anything(), "employee.read", { tenantId: "tenant-a" });
    expect(mocks.activityVisibility).toHaveBeenCalledWith(expect.anything(), { orgWide: true });
    expect(mocks.selectEmployeeMaster).toHaveBeenCalledWith(expect.anything(), { employeeIds: ["e1", "e2"], filters: { department: "Plant" }, limit: 25, offset: 0 });
    expect(result).toEqual({ rows: [{ employee_code: "E1" }], total: 1, scope: "tenant" });
  });

  it("reports a team scope for a manager and never queries when the permission check refuses", async () => {
    mocks.attendanceScopeKind.mockReturnValue("hierarchy");
    mocks.activityVisibility.mockResolvedValue({ employeeIds: ["e9"] });
    mocks.selectHeadcount.mockResolvedValue([]);
    expect((await source("headcount_by_department")(access(["employee.read"]), {}, PAGE)).scope).toBe("team");
    mocks.enforce.mockImplementation(() => { throw Object.assign(new Error("forbidden"), { status: 403 }); });
    await expect(source("employee_master")(access([]), {}, PAGE)).rejects.toMatchObject({ status: 403 });
    expect(mocks.selectEmployeeMaster).not.toHaveBeenCalled();
  });

  it("maps the wage register, keeping pay fields null when the viewer is masked, and pages with the period", async () => {
    mocks.selectShiftNames.mockResolvedValue(new Map([["A", "General shift"]]));
    mocks.listWageRegister.mockResolvedValue({
      period: "2026-11", total: 51,
      items: [{ employeeCode: "E1", name: "Asha Rao", designation: "Operator", departmentName: "Plant", locationName: "Pune", shift: "A", attendedDays: 22, payableOtMinutes: 90, currency: "INR", basicMinor: null, grossMinor: null, netMinor: null }],
    });
    const result = await source("wage_register")(access(["payroll.read"]), { period: "2026-11" }, { limit: 25, offset: 50 });
    expect(mocks.listWageRegister).toHaveBeenCalledWith(expect.anything(), { period: "2026-11", search: "", page: 3, pageSize: 25 });
    expect(result.total).toBe(51);
    expect(result.rows[0]).toMatchObject({ employee_code: "E1", employee_name: "Asha Rao", department: "Plant", shift: "General shift", basic: null, gross: null, net: null });
  });

  it("formats payslip money from minor units and reports the self scope for employees", async () => {
    mocks.listPayslips.mockResolvedValue({
      total: 1, scope: "self",
      items: [{ period: "2026-11", employeeCode: "E1", employeeName: "Asha", runDisplayCode: "RUN-1", currency: "INR", grossMinor: 5000050, deductionsMinor: 100000, netMinor: 4900050, totalsRecorded: true, state: "published" }],
    });
    const result = await source("payslip_register")(access([], "emp-1"), { period: "2026-11", status: "published" }, PAGE);
    expect(mocks.listPayslips).toHaveBeenCalledWith(expect.anything(), { period: "2026-11", state: "published", page: 1, pageSize: 25 });
    expect(result.scope).toBe("self");
    expect(result.rows[0]).toMatchObject({ gross: "50000.50", deductions: "1000.00", net: "49000.50", status: "published" });

    // A payslip whose run has not stored totals yet reports its amounts as missing, never as 0.
    mocks.listPayslips.mockResolvedValue({ total: 1, scope: "all", items: [{ period: "2026-12", employeeCode: "E1", employeeName: "Asha", runDisplayCode: "RUN-2", currency: "INR", grossMinor: 0, deductionsMinor: 0, netMinor: 0, totalsRecorded: false, state: "generated" }] });
    const open = await source("payslip_register")(access(["payroll.read"]), {}, PAGE);
    expect(open.rows[0]).toMatchObject({ gross: null, deductions: null, net: null });
  });

  it("maps statutory dues and the leave reports", async () => {
    mocks.loadStatutoryDues.mockResolvedValue({
      rows: [{ head: "pf", legalEntityName: "Acme Ltd", stateCode: null, currency: "INR", employeeMinor: "120000", employerMinor: null, totalMinor: "120000", employees: 12, dueDate: "2026-12-15", status: "pending", overdueDays: null }],
    });
    const dues = await source("statutory_dues")(access(["compliance.filing.read"]), { period: "2026-11" }, PAGE);
    expect(mocks.loadStatutoryDues).toHaveBeenCalledWith(expect.anything(), "2026-11");
    expect(dues.rows[0]).toMatchObject({ head: "pf", employee_share: "1200.00", employer_share: null, total: "1200.00", due_date: "2026-12-15", overdue_days: 0 });

    mocks.leaveReport.mockResolvedValue({
      scope: "self",
      types: [{ leaveType: "EL", name: "Earned leave", days: 4.5, requests: 2 }, { leaveType: "SL", name: "Sick leave", days: 1, requests: 1 }],
      months: [{ month: "2026-12", approved: 2, pending: 1, rejected: 0, requests: 3 }],
    });
    const byType = await source("leave_by_type")(access([], "emp-1"), { search: "earned" }, PAGE);
    expect(byType).toEqual({ rows: [{ leave_type: "Earned leave", days: 4.5, requests: 2 }], total: 1, scope: "self" });
    const trend = await source("leave_monthly_trend")(access([], "emp-1"), {}, PAGE);
    expect(trend.rows).toEqual([{ month: "2026-12", approved_days: 2, pending_days: 1, rejected_days: 0, requests: 3 }]);
  });

  it("runs the attendance reports on the day ledger inside the caller's attendance scope", async () => {
    mocks.historyRange.mockReturnValue({ from: "2026-12-01", to: "2026-12-08" });
    mocks.resolveAttendanceScope.mockResolvedValue({ kind: "hierarchy", employeeIds: ["e1"] });
    mocks.selectAttendanceSummary.mockResolvedValue([{ employee_code: "E1", present_days: 5 }]);
    const summary = await source("team_attendance_summary")(access(["attendance.read"]), { from: "2026-12-01", department: "Plant" }, PAGE);
    expect(mocks.selectAttendanceSummary).toHaveBeenCalledWith(expect.anything(), { employeeIds: ["e1"], from: "2026-12-01", to: "2026-12-08", filters: { from: "2026-12-01", department: "Plant" } });
    expect(summary).toMatchObject({ total: 1, scope: "team" });

    const day = { attendance_date: "2026-12-02", employee_code: "E1", employee_name: "A", department: "Plant", shift: "General", gross_span_minutes: 540, break_minutes: 30, productive_minutes: 480, overtime_minutes: 30, day_status: "present" };
    mocks.resolveAttendanceScope.mockResolvedValue({ kind: "tenant", employeeIds: ["e1"] });
    mocks.selectAttendanceDays.mockResolvedValue({ rows: [day], total: 1 });
    const breaks = await source("break_register")(access(["attendance.read"]), { to: "2026-12-05" }, PAGE);
    expect(mocks.selectAttendanceDays).toHaveBeenCalledWith(expect.anything(), { kind: "breaks", employeeIds: ["e1"], from: "2026-12-01", to: "2026-12-08", filters: { to: "2026-12-05" }, limit: 25, offset: 0 });
    expect(breaks).toEqual({ rows: [day], total: 1, scope: "tenant" });
    const overtime = await source("overtime_register")(access(["attendance.read"]), {}, PAGE);
    expect(mocks.selectAttendanceDays).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ kind: "overtime" }));
    expect(overtime.total).toBe(1);
  });

  it("requires audit.read for the audit trail and passes the caller's visible actors", async () => {
    mocks.selectAuditTrail.mockResolvedValue({ rows: [{ action: "x" }], total: 1 });
    mocks.activityVisibility.mockResolvedValue({ userIds: ["u1"], seesPlatformActions: false });
    const result = await source("audit_trail")(access(["audit.read"]), { search: "run" }, PAGE);
    expect(mocks.enforce).toHaveBeenCalledWith(expect.anything(), "audit.read", { tenantId: "tenant-a" });
    expect(mocks.selectAuditTrail).toHaveBeenCalledWith(expect.anything(), { filters: { search: "run" }, actors: { userIds: ["u1"], seesPlatformActions: false }, limit: 25, offset: 0 });
    expect(result).toEqual({ rows: [{ action: "x" }], total: 1, scope: "tenant" });
  });
});
