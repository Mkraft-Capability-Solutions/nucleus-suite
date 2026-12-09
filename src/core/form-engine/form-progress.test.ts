import { describe, expect, it } from "vitest";
import { clipValue, groupFieldsByKind, isFilledValue, sectionDone, summarizeProgress, type ProgressItem } from "./form-progress";

const item = (key: string, required: boolean, filled: boolean, extra: Partial<ProgressItem> = {}): ProgressItem => ({ key, label: key, required, filled, ...extra });

describe("isFilledValue", () => {
  it("treats blank text, empty arrays, false and non-finite numbers as empty", () => {
    expect(isFilledValue("  ")).toBe(false);
    expect(isFilledValue([])).toBe(false);
    expect(isFilledValue(false)).toBe(false);
    expect(isFilledValue(Number.NaN)).toBe(false);
    expect(isFilledValue(null)).toBe(false);
    expect(isFilledValue("x")).toBe(true);
    expect(isFilledValue(0)).toBe(true);
    expect(isFilledValue(true)).toBe(true);
  });
});

describe("summarizeProgress", () => {
  it("counts required fields, missing and invalid ones, skipping read-only fields", () => {
    const summary = summarizeProgress([
      item("a", true, true),
      item("b", true, false),
      item("c", false, true, { error: "bad" }),
      item("d", true, false, { skipped: true }),
    ]);
    expect(summary.required).toBe(2);
    expect(summary.requiredFilled).toBe(1);
    expect(summary.filled).toBe(2);
    expect(summary.missing.map((m) => m.key)).toEqual(["b"]);
    expect(summary.invalid.map((m) => m.key)).toEqual(["c"]);
    expect(summary.ratio).toBe(0.5);
    expect(summary.complete).toBe(false);
  });

  it("is complete with nothing required once something is filled", () => {
    expect(summarizeProgress([item("a", false, true)])).toMatchObject({ ratio: 1, complete: true });
    expect(summarizeProgress([item("a", false, false)]).ratio).toBe(0);
  });
});

describe("sectionDone", () => {
  it("needs every required field, no errors and at least one value", () => {
    expect(sectionDone([item("a", true, true), item("b", false, false)])).toBe(true);
    expect(sectionDone([item("a", false, false)])).toBe(false);
    expect(sectionDone([item("a", true, true, { error: "x" })])).toBe(false);
    expect(sectionDone([])).toBe(false);
  });
});

describe("groupFieldsByKind", () => {
  it("orders details, schedule, attachments and notes and keeps field order", () => {
    const groups = groupFieldsByKind([{ kind: "textarea", k: 1 }, { kind: "text", k: 2 }, { kind: "date", k: 3 }, { kind: "file", k: 4 }, { kind: "select", k: 5 }]);
    expect(groups.map((g) => g.id)).toEqual(["details", "schedule", "attachments", "notes"]);
    expect(groups[0]?.fields.map((f) => f.k)).toEqual([2, 5]);
  });

  it("keeps a single section when every field shares one group", () => {
    expect(groupFieldsByKind([{ kind: "date" }, { kind: "time" }]).map((g) => g.id)).toEqual(["details"]);
  });
});

describe("clipValue", () => {
  it("collapses whitespace and cuts long text at a word boundary", () => {
    expect(clipValue("a  b\nc")).toBe("a b c");
    const long = clipValue("word ".repeat(60), 20);
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBeLessThanOrEqual(21);
  });
});
