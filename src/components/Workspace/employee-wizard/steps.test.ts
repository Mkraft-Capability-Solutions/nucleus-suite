import { describe, expect, it } from "vitest";
import { ROW_GROUPS, SECTIONS } from "./fields";
import { FIRST_GROUP_ID, WIZARD_GROUPS, WIZARD_STEPS, groupOfSection } from "./steps";

describe("employee wizard groups", () => {
  it("places every field section and row group in exactly one group", () => {
    const expected = [...SECTIONS.map((s) => s.id), ...ROW_GROUPS.map((g) => g.id)].sort();
    const placed = WIZARD_GROUPS.flatMap((g) => g.sections.map((s) => s.id));
    expect([...placed].sort()).toEqual(expected);
    expect(new Set(placed).size).toBe(placed.length);
    expect(WIZARD_STEPS.map((s) => s.id)).toEqual(placed);
  });

  it("maps sections back to their group", () => {
    expect(groupOfSection("identity")).toBe("personal");
    expect(groupOfSection("placement")).toBe("employment");
    expect(groupOfSection("nominees")).toBe("pay");
    expect(groupOfSection("experience")).toBe("background");
    expect(groupOfSection("unknown")).toBe(FIRST_GROUP_ID);
  });

  it("keeps the row-group kind on row sections", () => {
    for (const group of ROW_GROUPS) expect(WIZARD_STEPS.find((s) => s.id === group.id)?.kind).toBe("rows");
  });
});
