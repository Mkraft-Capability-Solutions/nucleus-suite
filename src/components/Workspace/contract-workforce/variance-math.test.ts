import { describe, expect, it } from "vitest";
import { checkApprovedAmount, defaultApprovedText, formatMinorExact, shortfallMinor } from "./variance-math";

describe("variance money preview", () => {
  it("starts from the verified amount at the currency's precision, and empty when nothing was billed", () => {
    expect(defaultApprovedText(120, 1234567, "INR")).toBe("12345.67");
    expect(defaultApprovedText(120, 1500, "JPY")).toBe("1500");
    expect(defaultApprovedText(0, 1234567, "INR")).toBe("");
    expect(defaultApprovedText(10, 100, "??")).toBe("");
  });

  it("parses the amount to pay and refuses more than a positive invoice", () => {
    expect(checkApprovedAmount("100.50", "INR", 20000)).toEqual({ minor: 10050, problem: null });
    expect(checkApprovedAmount("200.01", "INR", 20000)).toEqual({ minor: 20001, problem: "over" });
    expect(checkApprovedAmount("5", "INR", 0)).toEqual({ minor: 500, problem: null });
    expect(checkApprovedAmount("1.234", "INR", 20000).problem).toBe("invalid");
    expect(checkApprovedAmount("-3", "INR", 20000).problem).toBe("invalid");
    expect(checkApprovedAmount("", "INR", 20000).problem).toBe("invalid");
  });

  it("reports the shortfall against the invoice, never a negative one", () => {
    expect(shortfallMinor(20000, 15000)).toBe(5000);
    expect(shortfallMinor(20000, 20000)).toBe(0);
    expect(shortfallMinor(0, 500)).toBe(0);
  });

  it("formats with Intl at the currency's precision", () => {
    expect(formatMinorExact("en-US", 10050, "USD")).toBe("$100.50");
    expect(formatMinorExact("en-US", 1500, "JPY")).toBe("¥1,500");
  });
});
