import { describe, expect, it } from "vitest";
import { daysBetween, formatMinorAmount, monthBounds, returnReasonMinimum, toMinor, validateAsset, validateNomination, validateReturn, type AssetForm } from "./dialog-rules";

const t = (_key: string, fallback: string, params?: Record<string, string | number>) =>
  fallback.replace(/\{(\w+)\}/g, (_m, name: string) => String(params?.[name] ?? `{${name}}`));

const ASSET: AssetForm = { assetType: "laptop", brand: "Dell", model: "Latitude 5440", assetCode: "LT-0042", serialNumber: "SN123", condition: "new", value: "", currency: "", issuedOn: "2026-12-01", reason: "" };

describe("onboarding dialog rules", () => {
  it("validates the asset catalogue fields and the allocation fields only with a holder", () => {
    expect(validateAsset(ASSET, false, t)).toEqual({});
    expect(validateAsset({ ...ASSET, assetCode: "-bad tag" }, false, t).assetCode).toBeDefined();
    expect(validateAsset({ ...ASSET, value: "1200" }, false, t).currency).toBeDefined();
    expect(validateAsset(ASSET, true, t).reason).toBe("Enter at least 3 characters.");
    expect(validateAsset({ ...ASSET, reason: "New joiner kit", issuedOn: "2026-13-40" }, true, t).issuedOn).toBeDefined();
  });

  it("needs a recovery and longer remarks for a damaged or lost return", () => {
    expect(returnReasonMinimum("good")).toBe(3);
    expect(returnReasonMinimum("lost")).toBe(10);
    const errors = validateReturn({ condition: "damaged", returnedOn: "2026-12-05", recovery: "", reason: "cracked", issuedOn: "2026-12-01" }, t);
    expect(errors.recovery).toBeDefined();
    expect(errors.reason).toBe("Enter at least 10 characters.");
    expect(validateReturn({ condition: "good", returnedOn: "2026-11-30", recovery: "", reason: "Exit", issuedOn: "2026-12-01" }, t).returnedOn).toBeDefined();
  });

  it("checks the nomination ceiling and period order", () => {
    const base = { hasNominee: true, programmeId: "p1", citation: "Led the plant safety drive.", amount: "6000", period: ["2026-12-01", "2026-12-31"] as [string, string], ceilingMinor: 500_000 };
    expect(validateNomination(base, 10, t, () => "5,000").amount).toBe("The programme allows at most 5,000.");
    expect(validateNomination({ ...base, amount: "", period: ["2026-12-31", "2026-12-01"] }, 10, t, () => "").period).toBeDefined();
    expect(validateNomination({ ...base, amount: "" }, 10, t, () => "")).toEqual({});
  });

  it("computes months, day spans, minor units and money text", () => {
    expect(monthBounds("2028-02-10")).toEqual(["2028-02-01", "2028-02-29"]);
    expect(daysBetween("2026-12-01", "2026-12-09")).toBe(8);
    expect(daysBetween(null, "2026-12-09")).toBeNull();
    expect(toMinor("12.345")).toBe(1235);
    expect(toMinor("")).toBeNull();
    expect(formatMinorAmount(123_400, "INR", "en-IN")).toBe("₹1,234.00");
    expect(formatMinorAmount(null, "INR", "en")).toBeNull();
  });
});
