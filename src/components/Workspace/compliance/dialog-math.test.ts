import { describe, expect, it } from "vitest";
import { ACCIDENT_EMPTY, accidentBody, validateAccident } from "./accident-form";
import { absMinorString, countBlank, currencyExponent, daysBetween, isIsoDate, majorInputToMinor, subtractMinorStrings } from "./dialog-math";

const t = (_key: string, fallback: string) => fallback;

describe("compliance dialog maths", () => {
  it("takes the minor-unit exponent from Intl and refuses unknown codes", () => {
    expect(currencyExponent("INR")).toBe(2);
    expect(currencyExponent("JPY")).toBe(0);
    expect(currencyExponent("KWD")).toBe(3);
    expect(currencyExponent("inr")).toBeNull();
    expect(currencyExponent("")).toBeNull();
  });

  it("converts typed major units to exact minor units per currency", () => {
    expect(majorInputToMinor("1250.50", "INR")).toBe(125050);
    expect(majorInputToMinor("0.1", "INR")).toBe(10);
    expect(majorInputToMinor("1250", "JPY")).toBe(1250);
    expect(majorInputToMinor("12.5", "JPY")).toBeNull();
    expect(majorInputToMinor("1.234", "KWD")).toBe(1234);
    expect(majorInputToMinor("-5", "INR")).toBeNull();
    expect(majorInputToMinor("abc", "INR")).toBeNull();
    expect(majorInputToMinor("99999999999999999999", "INR")).toBeNull();
  });

  it("counts whole days between ISO dates", () => {
    expect(daysBetween("2026-01-15", "2026-01-20")).toBe(5);
    expect(daysBetween("2026-03-01", "2026-02-28")).toBe(-1);
    expect(daysBetween("2026-01-15", "nope")).toBeNull();
    expect(isIsoDate("2026-02-30")).toBe(true);
    expect(isIsoDate("2026-2-3")).toBe(false);
  });

  it("subtracts minor-unit strings exactly", () => {
    expect(subtractMinorStrings("90071992547409930", "1")).toBe("90071992547409929");
    expect(subtractMinorStrings("100", "250")).toBe("-150");
    expect(absMinorString("-150")).toBe("150");
    expect(subtractMinorStrings("1.5", "1")).toBeNull();
  });

  it("counts blank required fields", () => {
    expect(countBlank({ a: " ", b: "x", c: "" }, ["a", "b", "c"])).toBe(2);
  });
});

describe("Form 18 accident draft", () => {
  const filled = {
    ...ACCIDENT_EMPTY, injuredPersonName: "A Worker", tokenNo: "T-1", occupation: "Fitter", exactPlace: "Bay 2",
    dateOfOccurrence: "2026-01-10", natureOfInjury: "Cut", lostWorkdays: "2.5", remedialActions: "Guard fitted",
  };

  it("requires the Section 88 particulars and checks dates and ranges", () => {
    expect(Object.keys(validateAccident(ACCIDENT_EMPTY, "2026-01-20", t))).toHaveLength(8);
    expect(validateAccident(filled, "2026-01-20", t)).toEqual({});
    expect(validateAccident({ ...filled, dateOfOccurrence: "2026-02-01" }, "2026-01-20", t).dateOfOccurrence).toBeTruthy();
    expect(validateAccident({ ...filled, inspectorateNotifiedOn: "2026-01-05" }, "2026-01-20", t).inspectorateNotifiedOn).toBeTruthy();
    expect(validateAccident({ ...filled, lostWorkdays: "400" }, "2026-01-20", t).lostWorkdays).toBeTruthy();
    expect(validateAccident({ ...filled, age: "12" }, "2026-01-20", t).age).toBeTruthy();
  });

  it("sends numbers as numbers and leaves blank optional fields out", () => {
    const body = accidentBody({ ...filled, age: "34", sex: "  " });
    expect(body).toMatchObject({ action: "accident", lostWorkdays: 2.5, age: 34, injuredPersonName: "A Worker" });
    expect(body).not.toHaveProperty("sex");
    expect(body).not.toHaveProperty("causeOfAccident");
  });
});
