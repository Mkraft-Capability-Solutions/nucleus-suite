import { describe, expect, it } from "vitest";
import { buildPersonPayload } from "@/modules/core-hr/form/person-payload";
import { crossFieldErrors } from "@/modules/core-hr/form/EmployeeForm";
import { SALARY_CURRENCIES, currencyDigits, currencyName, formatMoney, fromMinorUnits, isSalaryCurrency, toMinorUnits } from "./currencies";

describe("salary currencies", () => {
  it("stores amounts in each currency's own minor units", () => {
    expect(toMinorUnits("1,50,000.50", "INR")).toBe(15000050);
    expect(toMinorUnits("4500", "USD")).toBe(450000);
    expect(toMinorUnits("250000", "JPY")).toBe(250000);
    expect(toMinorUnits("1.250", "KWD")).toBe(1250);
    expect(currencyDigits("KWD")).toBe(3);
    expect(fromMinorUnits(15000050, "INR")).toBe("150000.50");
    expect(fromMinorUnits(250000, "JPY")).toBe("250000");
    expect(fromMinorUnits(1250, "KWD")).toBe("1.250");
  });

  it("refuses amounts the currency cannot hold", () => {
    expect(toMinorUnits("100.5", "JPY")).toBeNull();
    expect(toMinorUnits("10.123", "USD")).toBeNull();
    expect(toMinorUnits("-5", "INR")).toBeNull();
    expect(toMinorUnits("abc", "INR")).toBeNull();
    expect(toMinorUnits("", "INR")).toBeNull();
    expect(isSalaryCurrency("USD")).toBe(true);
    expect(isSalaryCurrency("XYZ")).toBe(false);
  });

  it("formats in the currency", () => {
    expect(formatMoney(15000050, "INR")).toBe("₹1,50,000.50");
    expect(formatMoney(250000, "JPY")).toContain("2,50,000");
  });

  it("sends the salary with its currency and keeps it out of the profile", () => {
    const payload = buildPersonPayload({ firstName: "A", lastName: "B", basicSalary: "4,500.75", salaryCurrency: "USD", salaryMasked: false }, null);
    expect(payload.basicSalaryMinor).toBe(450075);
    expect(payload.currency).toBe("USD");
    expect(payload.basicSalary).toBeUndefined();
    expect((payload.details as Record<string, unknown>).basicSalary).toBeUndefined();
    expect((payload.details as Record<string, unknown>).salaryCurrency).toBeUndefined();
    const noSalary = buildPersonPayload({ firstName: "A", lastName: "B", basicSalary: "", salaryCurrency: "INR" }, null);
    expect(noSalary.basicSalaryMinor).toBeUndefined();
    expect(noSalary.currency).toBe("INR");
  });

  it("checks the amount against the chosen currency in the form", () => {
    const t = (_namespace: string, key: string, params: Record<string, string | number> = {}) => `${key}:${JSON.stringify(params)}`;
    expect(crossFieldErrors({ basicSalary: "100.5", salaryCurrency: "JPY" }, t).basicSalary).toBe('err_salary_whole:{"currency":"JPY"}');
    expect(crossFieldErrors({ basicSalary: "100.505", salaryCurrency: "USD" }, t).basicSalary).toBe('err_salary_decimals:{"currency":"USD","digits":2}');
    expect(crossFieldErrors({ basicSalary: "1.255", salaryCurrency: "KWD" }, t).basicSalary).toBeUndefined();
  });

  it("names every salary currency in the reader's language", () => {
    expect(currencyName("INR", "hi")).toBe(new Intl.DisplayNames(["hi"], { type: "currency" }).of("INR"));
    expect(currencyName("INR", "hi")).not.toBe("Indian rupee");
    expect(currencyName("JPY", "ja")).not.toBe("JPY");
    for (const currency of SALARY_CURRENCIES) for (const locale of ["en", "ar"]) expect(currencyName(currency.code, locale)).not.toBe(currency.code);
  });

  it("falls back to the registry name when the runtime cannot name the currency", () => {
    expect(currencyName("INR", "not a locale tag")).toBe("Indian rupee");
    expect(currencyName("ZZZ", "en")).toBe("ZZZ");
  });
});
