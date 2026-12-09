import { describe, expect, it } from "vitest";
import { recordHeading, recordValue, type ModuleRecord, type OperationalModule } from "./data";

const payrollRuns: OperationalModule = {
  id: "payroll_runs",
  screenId: "payroll_runs",
  title: "Payroll run cockpit",
  primary: "payroll",
  fields: [
    { key: "period", label: "Payroll period", type: "text" },
    { key: "runType", label: "Run type", type: "text" },
  ] as OperationalModule["fields"],
  states: ["draft", "finalized"],
  actions: [],
  columns: ["Period", "Run type", "Population", "Status"],
};

const run = (attributes: Record<string, unknown>): ModuleRecord => ({
  id: "6b39963a-3a5a-48ee-9142-231b14fca0c3",
  status: "finalized",
  employeeId: null,
  attributes,
  createdAt: null,
  updatedAt: null,
});

describe("recordValue on domain-table registers", () => {
  it("reads snake_case columns for camelCase registry fields", () => {
    expect(recordValue(run({ period: "2026-10", run_type: "regular" }), "Run type", payrollRuns, {})).toBe("regular");
  });

  it("resolves Run type and Population from the payroll run columns", () => {
    const record = run({ period: "2026-10", scope: "monthly", employee_count: 68 });
    expect(recordValue(record, "Run type", payrollRuns, {})).toBe("monthly");
    expect(recordValue(record, "Population", payrollRuns, {})).toBe("68");
  });

  it("shows a localised Not available marker when the record has no value", () => {
    expect(recordValue(run({ period: "2026-10" }), "Population", payrollRuns, {})).toBe("Not available");
  });
});

describe("recordHeading", () => {
  it("never falls back to the raw record id", () => {
    expect(recordHeading(run({ period: "2026-10" }), payrollRuns, {})).toBe("2026-10");
    expect(recordHeading(run({}), payrollRuns, {})).not.toContain("6b39963a");
  });

  it("prefers a reference or name when the record has one", () => {
    expect(recordHeading(run({ reference: "PR-2026-10", period: "2026-10" }), payrollRuns, {})).toBe("PR-2026-10");
  });
});
