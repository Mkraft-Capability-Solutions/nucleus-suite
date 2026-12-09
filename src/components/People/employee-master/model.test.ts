import { describe, expect, it } from "vitest";
import type { EmployeeMasterView } from "@/lib/employee-master/contract";
import {
  buildPatch, canWriteMaster, countdownTone, daysUntil, draftFromView, isRecordId, issueCode, localToday, mapServerIssues, validateDraft,
} from "./model";
import { failureKey } from "./api";

const ID = "00000000-0000-4000-8000-000000000001";
const REASON = "Corrected after document review";

function view(overrides: Partial<EmployeeMasterView["visa"]> = {}, customFields: EmployeeMasterView["customFields"] = []): EmployeeMasterView {
  return {
    id: ID, version: 7,
    core: { employeeCode: "E-1", firstName: "Test", lastName: "Person", workEmail: null, designation: "D", department: "Dep", location: "L", status: "active", joiningDate: "2024-01-01", legalEntityId: null },
    currency: { baseCurrency: "INR", payrollCurrency: null, fxRateOverride: null, payoutBankCurrency: null, legacyCurrency: "INR" },
    visa: {
      isExpatriate: false, homeCountry: null, hostCountry: null, taxResidencyCountry: null, sponsorEntityId: null, visaType: null,
      visaNumber: null, visaNumberLast4: null, visaNumberMasked: true, visaIssuingCountry: null, visaIssueDate: null, visaExpiryDate: null,
      visaEntryType: null, workPermitNumber: null, workPermitExpiryDate: null,
      passportNumber: null, passportNumberLast4: null, passportNumberMasked: true, passportIssuingCountry: null, passportIssueDate: null, passportExpiryDate: null, dependentVisaCount: null, ...overrides,
    },
    customFields,
  };
}

describe("buildPatch", () => {
  it("returns null when nothing changed", () => {
    const current = view();
    expect(buildPatch(current, draftFromView(current))).toBeNull();
  });

  it("sends only changed fields, upper-cased ISO codes, numeric FX and the version", () => {
    const current = view();
    const draft = { ...draftFromView(current), reason: REASON, payrollCurrency: "usd", fxRateOverride: "83.25", homeCountry: "in" };
    expect(buildPatch(current, draft)).toEqual({ version: 7, reason: REASON, currency: { payrollCurrency: "USD", fxRateOverride: 83.25 }, visa: { homeCountry: "IN" } });
  });

  it("clears values with null and keeps the stored visa number when the input is empty", () => {
    const current = view({ visaType: "Work", visaNumberLast4: "1234" });
    const draft = { ...draftFromView(current), reason: REASON, visaType: "" };
    expect(buildPatch(current, draft)).toEqual({ version: 7, reason: REASON, visa: { visaType: null } });
    expect(buildPatch(current, { ...draft, visaNumber: " AB-9876 " })?.visa?.visaNumber).toBe("AB-9876");
  });

  it("types custom values by definition", () => {
    const current = view({}, [
      { id: "d1", key: "shirt_size", label: "Shirt", type: "NUMBER", required: false, options: [], sortOrder: 1, value: null },
      { id: "d2", key: "remote", label: "Remote", type: "BOOLEAN", required: false, options: [], sortOrder: 2, value: null },
    ]);
    const draft = { ...draftFromView(current), custom: { shirt_size: "42", remote: true } };
    expect(buildPatch(current, draft)?.customFields).toEqual({ shirt_size: 42, remote: true });
  });
});

describe("validateDraft (mirrors the server contract)", () => {
  it("requires a change reason of at least ten characters on any edit", () => {
    const current = view();
    const changed = { ...draftFromView(current), payrollCurrency: "USD" };
    expect(validateDraft(current, changed)).toEqual({ reason: "reasonShort" });
    expect(validateDraft(current, { ...changed, reason: "too short" })).toEqual({ reason: "reasonShort" });
    expect(validateDraft(current, { ...changed, reason: REASON })).toEqual({});
  });

  it("requires the expatriate visa fields on the merged state", () => {
    const current = view();
    const errors = validateDraft(current, { ...draftFromView(current), reason: REASON, isExpatriate: true });
    expect(errors).toMatchObject({
      "visa.hostCountry": "required", "visa.visaType": "required", "visa.visaNumber": "required",
      "visa.visaIssuingCountry": "required", "visa.visaExpiryDate": "required",
    });
  });

  it("accepts a stored visa number for an expatriate", () => {
    const current = view({ isExpatriate: true, hostCountry: "AE", visaType: "Work", visaNumberLast4: "1234", visaIssuingCountry: "AE", visaExpiryDate: "2027-01-01" });
    expect(validateDraft(current, draftFromView(current))).toEqual({});
  });

  it("rejects expiry on or before issue, bad ISO codes, non-positive FX and malformed visa numbers", () => {
    const current = view();
    const errors = validateDraft(current, {
      ...draftFromView(current), reason: REASON, visaIssueDate: "2026-05-01", visaExpiryDate: "2026-05-01", baseCurrency: "RUPEE", homeCountry: "IND", fxRateOverride: "0", visaNumber: "ab$12",
    });
    expect(errors).toMatchObject({
      "visa.visaExpiryDate": "expiryAfterIssue", "currency.baseCurrency": "isoCurrency", "visa.homeCountry": "isoCountry",
      "currency.fxRateOverride": "fxPositive", "visa.visaNumber": "visaNumberChars",
    });
  });

  it("checks changed custom values against their definitions only", () => {
    const current = view({}, [
      { id: "d1", key: "band", label: "Band", type: "SELECT", required: true, options: ["A", "B"], sortOrder: 1, value: "A" },
      { id: "d2", key: "notes", label: "Notes", type: "TEXT", required: true, options: [], sortOrder: 2, value: null },
    ]);
    expect(validateDraft(current, draftFromView(current))).toEqual({});
    expect(validateDraft(current, { ...draftFromView(current), reason: REASON, custom: { band: "", notes: null } })).toEqual({ "customFields.band": "required" });
  });
});

describe("server issue mapping", () => {
  it("maps contract messages to codes and keeps the first issue per field", () => {
    expect(mapServerIssues([
      { field: "visa.sponsorEntityId", issue: "Choose a legal entity of this organisation." },
      { field: "visa.sponsorEntityId", issue: "Something else" },
      { field: "visa.visaType", issue: "Too big: expected string to have <=60 characters" },
      { field: "core.firstName", issue: "unexpected" },
    ])).toEqual({ "visa.sponsorEntityId": "sponsor", "visa.visaType": "tooLong", "core.firstName": "invalid" });
    expect(issueCode("Use the format YYYY-MM-DD.")).toBe("date");
  });

  it("classifies request failures", () => {
    expect(failureKey({ ok: false, status: 409, code: "VERSION_CONFLICT", details: [] })).toBe("versionConflict");
    expect(failureKey({ ok: false, status: 409, code: "IDEMPOTENCY_CONFLICT", details: [] })).toBe("idempotency");
    expect(failureKey({ ok: false, status: 422, code: "VALIDATION_FAILED", details: [] })).toBe("validation");
    expect(failureKey({ ok: false, status: 403, code: "FORBIDDEN", details: [] })).toBe("forbidden");
    expect(failureKey({ ok: false, status: 0, code: "NETWORK", details: [] })).toBe("network");
    expect(failureKey({ ok: false, status: 500, code: "INTERNAL_ERROR", details: [] })).toBe("generic");
  });
});

describe("expiry countdown", () => {
  it("counts calendar days and picks the tone at the 15 / 30 day thresholds", () => {
    expect(daysUntil("2026-12-09", "2026-11-24")).toBe(15);
    expect(daysUntil("2026-03-01", "2026-02-28")).toBe(1);
    expect(daysUntil("bad", "2026-11-24")).toBeNull();
    expect(countdownTone(-1)).toBe("expired");
    expect(countdownTone(0)).toBe("danger");
    expect(countdownTone(15)).toBe("danger");
    expect(countdownTone(16)).toBe("warning");
    expect(countdownTone(30)).toBe("warning");
    expect(countdownTone(31)).toBe("ok");
  });

  it("formats the local date as YYYY-MM-DD", () => {
    expect(localToday(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});

describe("guards", () => {
  it("gates editing on employee.write or super admin", () => {
    expect(canWriteMaster(null)).toBe(false);
    expect(canWriteMaster({ permissions: ["employee.read"], roles: ["hr"] })).toBe(false);
    expect(canWriteMaster({ permissions: ["employee.write"], roles: [] })).toBe(true);
    expect(canWriteMaster({ permissions: [], roles: ["super_admin"] })).toBe(true);
  });

  it("recognises record ids", () => {
    expect(isRecordId(ID)).toBe(true);
    expect(isRecordId("EMP-001")).toBe(false);
  });
});
