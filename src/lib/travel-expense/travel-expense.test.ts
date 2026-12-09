import { describe, expect, it } from "vitest";
import { compareMinor, currencyExponent, majorToMinor, minorToMajor, percentOfMinor, sumMinor } from "./money";
import { advanceCeiling, evaluateLine, parsePolicy, receiptLimits, RECEIPT_PLATFORM_LIMITS, type TravelExpensePolicy } from "./policy";
import { claimInputSchema, CLAIM_CATEGORIES, deskActionSchema, travelInputSchema } from "./schema";
import { CLAIM_TRANSITIONS, edgesFrom, isDeskAction, nextStatus, stageFor, TRAVEL_TRANSITIONS } from "./workflow";
import { operationalResources } from "@/lib/operational-catalog";

const policy: TravelExpensePolicy = {
  currency: "INR", categoryLimitsMinor: { meal: 150_000, accommodation: 800_000 }, limitEnforcement: "flag", receiptRequiredAboveMinor: 50_000,
};

describe("money", () => {
  it("uses the currency exponent from Intl, not an assumed two decimals", () => {
    expect(currencyExponent("INR")).toBe(2);
    expect(currencyExponent("JPY")).toBe(0);
    expect(currencyExponent("KWD")).toBe(3);
    expect(currencyExponent("not-a-code")).toBeNull();
  });

  it("converts entered amounts to minor units exactly and refuses extra precision", () => {
    expect(majorToMinor("1250.50", "INR")).toBe(125_050);
    expect(majorToMinor("0.1", "INR")).toBe(10);
    expect(majorToMinor("1500", "JPY")).toBe(1500);
    expect(majorToMinor("1.5", "JPY")).toBeNull();
    expect(majorToMinor("1.2345", "KWD")).toBeNull();
    expect(majorToMinor("-5", "INR")).toBeNull();
    expect(majorToMinor("1e3", "INR")).toBeNull();
  });

  it("sums without floating-point drift", () => {
    expect(sumMinor([10, 20, 30])).toBe(60);
    expect(sumMinor([])).toBe(0);
    expect(minorToMajor(125_050, "INR")).toBe("1250.50");
    expect(minorToMajor(7, "KWD")).toBe("0.007");
    expect(() => sumMinor([Number.MAX_SAFE_INTEGER, 1])).toThrow(RangeError);
  });

  it("rounds a percentage cap down, never up", () => {
    expect(percentOfMinor(999, 50)).toBe(499);
    expect(percentOfMinor(100_000, 80)).toBe(80_000);
    expect(compareMinor(5, 7)).toBe(-1);
  });
});

describe("policy", () => {
  it("reports an unconfigured or malformed policy as absent rather than inventing limits", () => {
    expect(parsePolicy(null)).toBeNull();
    expect(parsePolicy({ currency: "inr" })).toBeNull();
    expect(parsePolicy({ currency: "INR" })).toMatchObject({ categoryLimitsMinor: {}, limitEnforcement: "flag" });
  });

  it("flags an over-limit line and requires a justification when the tenant flags", () => {
    const result = evaluateLine(policy, { category: "meal", amountMinor: 200_000, receiptDocumentId: "r" }, "INR");
    expect(result).toMatchObject({ limitMinor: 150_000, overLimit: true, issues: ["JUSTIFICATION_REQUIRED"] });
    expect(evaluateLine(policy, { category: "meal", amountMinor: 200_000, receiptDocumentId: "r", justification: "Client dinner for six guests" }, "INR").issues).toEqual([]);
  });

  it("blocks an over-limit line outright when the tenant blocks", () => {
    expect(evaluateLine({ ...policy, limitEnforcement: "block" }, { category: "meal", amountMinor: 150_001, receiptDocumentId: "r" }, "INR").issues).toEqual(["OVER_LIMIT"]);
  });

  it("requires a receipt at or above the threshold only", () => {
    expect(evaluateLine(policy, { category: "travel", amountMinor: 49_999 }, "INR")).toMatchObject({ receiptRequired: false, issues: [] });
    expect(evaluateLine(policy, { category: "travel", amountMinor: 50_000 }, "INR").issues).toEqual(["RECEIPT_REQUIRED"]);
    expect(evaluateLine(null, { category: "travel", amountMinor: 1 }, "INR").issues).toEqual(["RECEIPT_REQUIRED"]);
  });

  it("applies no limit when the policy currency differs from the claim currency", () => {
    const result = evaluateLine(policy, { category: "meal", amountMinor: 9_000_000, receiptDocumentId: "r" }, "AED");
    expect(result).toMatchObject({ comparable: false, limitMinor: null, overLimit: false, receiptRequired: true, issues: [] });
  });

  it("never loosens the platform receipt bounds", () => {
    expect(receiptLimits(null)).toEqual({ maxBytes: RECEIPT_PLATFORM_LIMITS.maxBytes, mimeTypes: [...RECEIPT_PLATFORM_LIMITS.mimeTypes] });
    expect(receiptLimits({ ...policy, receipts: { maxBytes: 1_000_000_000, mimeTypes: ["application/x-msdownload", "image/png"] } })).toEqual({ maxBytes: RECEIPT_PLATFORM_LIMITS.maxBytes, mimeTypes: ["image/png"] });
    expect(receiptLimits({ ...policy, receipts: { maxBytes: 2048 } }).maxBytes).toBe(2048);
  });

  it("caps the advance at the configured share of the estimate", () => {
    expect(advanceCeiling(null, 100_000)).toBe(100_000);
    expect(advanceCeiling({ ...policy, advanceMaxPercent: 75 }, 100_000)).toBe(75_000);
  });
});

describe("workflow", () => {
  it("runs requester → manager → finance for both kinds", () => {
    for (const kind of ["travel", "claim"] as const) {
      expect(nextStatus(kind, "submit", "draft")).toBe("submitted");
      expect(nextStatus(kind, "approve", "submitted")).toBe("manager_approved");
      expect(nextStatus(kind, "financeApprove", "manager_approved")).toBe("approved");
      expect(nextStatus(kind, "financeApprove", "submitted")).toBeNull();
      expect(nextStatus(kind, "approve", "approved")).toBeNull();
    }
  });

  it("gives return and reject to whoever holds the record", () => {
    expect(stageFor("claim", "reject", "submitted")).toBe("manager");
    expect(stageFor("claim", "reject", "manager_approved")).toBe("finance");
    expect(stageFor("travel", "return", "manager_approved")).toBe("finance");
    expect(stageFor("travel", "submit", "draft")).toBe("requester");
  });

  it("moves money only after approval", () => {
    expect(nextStatus("travel", "disburseAdvance", "manager_approved")).toBeNull();
    expect(nextStatus("travel", "disburseAdvance", "approved")).toBe("advance_paid");
    expect(nextStatus("travel", "settle", "advance_paid")).toBe("settled");
    expect(nextStatus("claim", "schedulePayroll", "approved")).toBe("payroll_scheduled");
    expect(nextStatus("claim", "reimburse", "payroll_scheduled")).toBe("reimbursed");
    expect(nextStatus("claim", "reimburse", "submitted")).toBeNull();
  });

  it("lists the edges out of a state and nothing from closed states", () => {
    expect(edgesFrom("claim", "approved").sort()).toEqual(["reimburse", "schedulePayroll"]);
    expect(edgesFrom("travel", "settled")).toEqual([]);
    expect(isDeskAction("claim", "settle")).toBe(false);
    expect(isDeskAction("travel", "settle")).toBe(true);
  });

  it("is the state machine the operational catalog declares, owned by the desk", () => {
    for (const [resource, transitions] of [["travel", TRAVEL_TRANSITIONS], ["expenses", CLAIM_TRANSITIONS]] as const) {
      const declared = operationalResources[resource].transitions;
      expect(Object.keys(declared).sort()).toEqual(Object.keys(transitions).sort());
      for (const [action, edge] of Object.entries(transitions)) {
        expect(declared[action]).toMatchObject({ from: [...edge.from], to: edge.to, desk: true });
      }
    }
  });
});

describe("schema", () => {
  const travel = {
    requestType: "business_travel", purpose: "Customer plant audit", origin: "Pune", destination: "Chennai", startDate: "2026-12-10", endDate: "2026-12-12",
    transport: "air", estimatedCostMinor: 4_500_000, advanceMinor: 2_000_000, contactPhone: "+91 98200 12345",
  };

  it("accepts a valid travel request and defaults to submitting it", () => {
    expect(travelInputSchema.parse(travel).submit).toBe(true);
  });

  it("refuses an end before the start and an advance above the estimate", () => {
    const result = travelInputSchema.safeParse({ ...travel, endDate: "2026-12-01", advanceMinor: 9_000_000 });
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message).sort()).toEqual(["ADVANCE_EXCEEDS_ESTIMATE", "END_BEFORE_START"]);
  });

  it("refuses unknown fields so nothing unchecked is stored", () => {
    expect(travelInputSchema.safeParse({ ...travel, status: "approved" }).success).toBe(false);
  });

  it("validates claim lines against the claim-type vocabulary and GSTIN format", () => {
    const line = { expenseDate: "2026-12-11", category: CLAIM_CATEGORIES[0], amountMinor: 12_000, description: "Cab to client site" };
    expect(claimInputSchema.safeParse({ title: "Chennai audit", lines: [line] }).success).toBe(true);
    expect(claimInputSchema.safeParse({ title: "Chennai audit", lines: [{ ...line, category: "casino" }] }).success).toBe(false);
    expect(claimInputSchema.safeParse({ title: "Chennai audit", lines: [{ ...line, vendorGstin: "27ABCDE1234F1Z5" }] }).success).toBe(true);
    expect(claimInputSchema.safeParse({ title: "Chennai audit", lines: [{ ...line, vendorGstin: "BAD" }] }).success).toBe(false);
    expect(claimInputSchema.safeParse({ title: "Chennai audit", lines: [] }).success).toBe(false);
  });

  it("accepts only a YYYY-MM payroll period on actions", () => {
    expect(deskActionSchema.safeParse({ period: "2026-12" }).success).toBe(true);
    expect(deskActionSchema.safeParse({ period: "2026-13" }).success).toBe(false);
    expect(deskActionSchema.safeParse({ approvedAmountMinor: -1 }).success).toBe(false);
  });
});
