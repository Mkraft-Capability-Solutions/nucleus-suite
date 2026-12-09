import { describe, expect, it } from "vitest";
import { compactPhone, flagEmoji, isValidPhone, phoneCountry, tidyPhoneInput } from "./phone";

describe("phone numbers", () => {
  it("keeps_only_phone_characters_and_one_leading_plus", () => {
    expect(tidyPhoneInput("+91 (98765) 432-10abc")).toBe("+91 (98765) 432-10");
    expect(tidyPhoneInput("98+765")).toBe("98765");
    expect(compactPhone("0044 20 7946 0958")).toBe("+442079460958");
  });

  it("finds_the_country_from_the_calling_code_longest_match_first", () => {
    expect(phoneCountry("+971 50 123 4567")).toEqual({ region: "AE", callingCode: "971", national: "501234567" });
    expect(phoneCountry("+1 (415) 555-0132")?.region).toBe("US");
    expect(phoneCountry("+44 20 7946 0958")?.region).toBe("GB");
    expect(phoneCountry("9876543210")).toEqual({ region: "IN", callingCode: "91", national: "9876543210" });
    expect(phoneCountry("09876543210")?.region).toBe("IN");
    expect(phoneCountry("+999 123")).toBeNull();
    expect(phoneCountry("12345")).toBeNull();
  });

  it("accepts_international_numbers_and_ten_digit_indian_mobiles_only", () => {
    for (const value of ["9876543210", "+91 98765 43210", "+91-9876543210", "+971 50 123 4567", "+1 415 555 0132", "+65 8123 4567", "+91 22 4567 8901"]) expect(isValidPhone(value)).toBe(true);
    for (const value of ["", "12345", "5876543210", "+91 12345", "+999 5551234567", "+1 23", "+91 123456789012"]) expect(isValidPhone(value)).toBe(false);
  });

  it("builds_the_flag_from_the_region", () => {
    expect(flagEmoji("IN")).toBe("\u{1F1EE}\u{1F1F3}");
    expect(flagEmoji("x")).toBe("");
  });
});
