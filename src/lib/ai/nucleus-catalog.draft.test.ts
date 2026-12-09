import { describe, expect, it } from "vitest";
import { findAction, validateDraft } from "@/lib/ai/nucleus-catalog";

const EMP = "11111111-2222-4333-8444-555555555555";

describe("assistant action drafts match the real API contracts", () => {
  it("builds the leave request body the leave API accepts, with an inclusive day count", () => {
    const action = findAction("apply_leave")!;
    expect(action.screen).toBe("leave_requests");
    const draft = validateDraft(action, { employeeId: EMP, leaveType: "CL", startsOn: "2026-11-23", endsOn: "2026-11-24", reason: "Family" });
    expect(draft.missing).toEqual([]);
    expect(draft.body).toEqual({ employeeId: EMP, leaveType: "CL", startsOn: "2026-11-23", endsOn: "2026-11-24", days: 2, reason: "Family" });
  });

  it("reports a missing employee and an invalid leave type instead of drafting", () => {
    const draft = validateDraft(findAction("apply_leave")!, { leaveType: "Casual Leave", startsOn: "2026-11-23", endsOn: "2026-11-23" });
    expect(draft.missing.map((m) => m.field)).toEqual(["employeeId", "leaveType"]);
  });

  it("turns punch times into timestamped in/out punches", () => {
    const draft = validateDraft(findAction("record_attendance_punches")!, { employeeId: EMP, workDate: "2026-11-20", punchIn: "09:30", punchOut: "18:15" });
    expect(draft.body).toEqual({ employeeId: EMP, workDate: "2026-11-20", punches: [{ type: "in", at: "2026-11-20T09:30:00+05:30", source: "web" }, { type: "out", at: "2026-11-20T18:15:00+05:30", source: "web" }] });
  });

  it("rejects malformed times and unknown correction kinds", () => {
    const draft = validateDraft(findAction("request_attendance_correction")!, { employeeId: EMP, date: "2026-11-20", kind: "forgot", reason: "Card reader down", claimedIn: "9am" });
    expect(draft.missing.map((m) => m.field)).toEqual(["kind", "claimedIn"]);
  });

  it("builds a travel request for the Travel & duty register, never a visa application", () => {
    const action = findAction("raise_travel_request")!;
    expect(action.path).toBe("/api/v1/operations/travel");
    expect(action.screen).toBe("ops_travel");
    expect(action.summary).toContain("does not apply for a visa");
    const draft = validateDraft(action, { employeeId: EMP, requestType: "business_travel", purpose: "Client project", origin: "Pune, IN", destination: "New York, US", startDate: "2027-01-04", endDate: "2027-01-29", transport: "air", estimatedCostMinor: "25000000", advanceMinor: "0", contactPhone: "+910000000000" });
    expect(draft.missing).toEqual([]);
    expect(draft.body).toEqual({ employeeId: EMP, requestType: "business_travel", purpose: "Client project", origin: "Pune, IN", destination: "New York, US", startDate: "2027-01-04", endDate: "2027-01-29", transport: "air", estimatedCostMinor: 25000000, advanceMinor: 0, contactPhone: "+910000000000" });
  });

  it("asks for amounts instead of accepting a guess in words", () => {
    const draft = validateDraft(findAction("raise_travel_request")!, { employeeId: EMP, requestType: "business_travel", purpose: "x", origin: "a", destination: "b", startDate: "2027-01-04", endDate: "2027-01-29", transport: "air", estimatedCostMinor: "about two lakh", advanceMinor: "0", contactPhone: "1" });
    expect(draft.missing.map((m) => m.field)).toEqual(["estimatedCostMinor"]);
  });
});
