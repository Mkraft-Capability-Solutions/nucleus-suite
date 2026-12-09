import { describe, expect, it } from "vitest";
import { amountInWords, integerInWords } from "./amount-in-words";

describe("integerInWords", () => {
  it("uses the Indian system with lakh and crore", () => {
    expect(integerInWords(338_000, true)).toBe("Three Lakh Thirty-Eight Thousand");
    expect(integerInWords(12_34_56_789, true)).toBe("Twelve Crore Thirty-Four Lakh Fifty-Six Thousand Seven Hundred Eighty-Nine");
    expect(integerInWords(0, true)).toBe("Zero");
  });
  it("uses the international system with million", () => {
    expect(integerInWords(1_234_567, false)).toBe("One Million Two Hundred Thirty-Four Thousand Five Hundred Sixty-Seven");
  });
  it("rejects negative and fractional input", () => {
    expect(() => integerInWords(-1, true)).toThrow(RangeError);
    expect(() => integerInWords(1.5, true)).toThrow(RangeError);
  });
});

describe("amountInWords", () => {
  it("matches the payslip design for INR", () => {
    expect(amountInWords(33_800_000, "INR", "en")).toBe("Indian Rupees Three Lakh Thirty-Eight Thousand Only");
  });
  it("spells paise", () => {
    expect(amountInWords(10_050, "INR", "en-IN")).toBe("Indian Rupees One Hundred and Fifty Paise Only");
  });
  it("returns null for non-English locales so no English sentence is shown", () => {
    expect(amountInWords(33_800_000, "INR", "hi")).toBeNull();
    expect(amountInWords(33_800_000, "INR", "ar")).toBeNull();
  });
});
