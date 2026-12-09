import { describe, expect, it } from "vitest";
import { withMemberNames, type TeamSummary } from "./data";

const team = (member: Partial<TeamSummary["employees"][number]>): TeamSummary => ({
  scope: { kind: "tenant", rootEmployeeId: null, visibleEmployees: 1 },
  summary: { visibleEmployees: 1, recordedDays: 0, present: 0, halfDay: 0, absent: 0, other: 0, productiveMinutes: 0, payableOtMinutes: 0 },
  employees: [{
    id: "1", employeeCode: "E1", firstName: "Asha", lastName: "Rao", designation: "Lead", department: "OU-100", location: "LOC-BLR",
    managerEmployeeId: null, managerName: null, recordedDays: 0, present: 0, halfDay: 0, absent: 0, other: 0, productiveMinutes: 0, payableOtMinutes: 0,
    ...member,
  }],
});

describe("attendance team names", () => {
  it("shows the masters' names instead of the stored codes", () => {
    const [member] = withMemberNames(team({ departmentName: "Engineering", locationName: "Bengaluru" })).employees;
    expect(member).toMatchObject({ department: "Engineering", location: "Bengaluru" });
  });

  it("keeps the stored value when the server sent no name", () => {
    const [member] = withMemberNames(team({})).employees;
    expect(member).toMatchObject({ department: "OU-100", location: "LOC-BLR" });
  });
});
