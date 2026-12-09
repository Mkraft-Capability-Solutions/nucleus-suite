import { describe, expect, it } from "vitest";
import { decimalToMinor, formatMinorString, minorToDecimalString } from "./minor-string";

describe("minor-unit strings", () => {
  it("renders minor units as an exact decimal string for any exponent", () => {
    expect(minorToDecimalString("12345", 2)).toBe("123.45");
    expect(minorToDecimalString("7", 3)).toBe("0.007");
    expect(minorToDecimalString("-5", 2)).toBe("-0.05");
    expect(minorToDecimalString("1200", 0)).toBe("1200");
    expect(minorToDecimalString("9007199254740993", 2)).toBe("90071992547409.93");
    expect(minorToDecimalString("1.5", 2)).toBeNull();
  });

  it("parses typed major amounts without floating point", () => {
    expect(decimalToMinor("1234.5", 2)).toBe("123450");
    expect(decimalToMinor("1234,50", 2)).toBe("123450");
    expect(decimalToMinor("0.07", 2)).toBe("7");
    expect(decimalToMinor("12", 0)).toBe("12");
    expect(decimalToMinor("1.234", 2)).toBeNull();
    expect(decimalToMinor("1,234.00", 2)).toBeNull();
    expect(decimalToMinor("-1", 2)).toBeNull();
  });

  it("formats with the currency's exponent", () => {
    expect(formatMinorString("123450", "INR", 2, "en-IN")).toBe("₹1,234.50");
    expect(formatMinorString("1200", "JPY", 0, "en-US")).toBe("¥1,200");
    expect(formatMinorString("x", "INR", 2, "en-IN")).toBeNull();
  });
});
