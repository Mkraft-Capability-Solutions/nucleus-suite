import { describe, expect, it } from "vitest";
import { formatLines, parseLines } from "./lines";

describe("master-data list lines", () => {
  it("round-trips typed columns", () => {
    const rows = [{ code: "EL", name: "Earned Leave", annualDays: 18, carryForward: 45, paid: true }, { code: "LOP", name: "Loss of Pay", annualDays: 0, carryForward: 0, paid: false }];
    expect(parseLines(formatLines(rows, "leaveTypes"), "leaveTypes")).toEqual(rows);
  });
  it("ignores blank lines and trims cells", () => {
    expect(parseLines("\n  DEP-HR |  Human Resources \n\n", "departments")).toEqual([{ code: "DEP-HR", name: "Human Resources" }]);
  });
});
