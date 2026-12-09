import { describe, expect, it } from "vitest";
import { IMPORT_FIELDS, autoMapColumns, mapRecords, missingRequired } from "./bulk-import-fields";

describe("bulk import field mapping", () => {
  it("maps headers by normalised name only and reports missing required fields", () => {
    const mapping = autoMapColumns(IMPORT_FIELDS.leave, ["Employee Code", "leave_type", "Other"]);
    expect(mapping).toEqual({ employeeCode: "Employee Code", leaveType: "leave_type", days: "", note: "" });
    expect(missingRequired(IMPORT_FIELDS.leave, mapping)).toEqual(["days"]);
  });
  it("builds records from mapped columns and drops empty cells", () => {
    expect(mapRecords([{ A: "E1", B: " " }], { employeeCode: "A", days: "B", note: "" })).toEqual([{ employeeCode: "E1" }]);
  });
});
