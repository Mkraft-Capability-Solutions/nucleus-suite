import { describe, expect, it } from "vitest";
import { csvCell, csvRow, decideAction, deskCapabilities, periodIsOpen, settlementOf, sniffMatchesMime, type DeskCapabilities, type DeskRecordFacts } from "./rules";
import { availableActions, claimTotals, storedLines, toClaimView, toTravelView } from "./mappers";
import type { RecordRow } from "./repository";

const caps = (granted: string[]): DeskCapabilities => deskCapabilities((permission) => granted.includes(permission));
const EMPLOYEE = caps(["workforce.travel.self.read", "workforce.travel.self.write"]);
const MANAGER = caps(["workforce.travel.self.read", "workforce.travel.self.write", "workforce.travel.team.read", "workforce.travel.team.approve"]);
const FINANCE = caps(["workforce.travel.read", "workforce.travel.approve", "workforce.travel.self.write"]);
const HR = caps(["workforce.travel.read", "workforce.travel.write", "workforce.travel.approve"]);

const requester = { membershipId: "m-req", employeeId: "e-req" };
const manager = { membershipId: "m-mgr", employeeId: "e-mgr" };
const finance = { membershipId: "m-fin", employeeId: "e-fin" };

const record = (overrides: Partial<DeskRecordFacts> = {}): DeskRecordFacts => ({
  status: "submitted", employeeId: "e-req", createdByMembershipId: "m-req", employeeManagerId: "e-mgr", managerApproverMembershipId: null, ...overrides,
});

describe("decideAction", () => {
  it("lets only the requester submit and cancel their own request", () => {
    expect(decideAction("claim", "submit", record({ status: "draft" }), requester, EMPLOYEE)).toMatchObject({ allowed: true, to: "submitted", actingAs: "requester" });
    expect(decideAction("claim", "cancel", record(), manager, MANAGER)).toEqual({ allowed: false, reason: "FORBIDDEN" });
  });

  it("lets a tenant-wide writer act on a request they filed for someone else", () => {
    expect(decideAction("travel", "submit", record({ status: "draft", createdByMembershipId: "m-hr" }), { membershipId: "m-hr", employeeId: null }, HR)).toMatchObject({ allowed: true, actingAs: "on_behalf" });
  });

  it("gives the manager stage to the reporting manager", () => {
    expect(decideAction("claim", "approve", record(), manager, MANAGER)).toMatchObject({ allowed: true, to: "manager_approved", actingAs: "manager" });
    expect(decideAction("claim", "approve", record({ employeeManagerId: "e-other" }), manager, MANAGER)).toEqual({ allowed: false, reason: "FORBIDDEN" });
  });

  it("lets a tenant-wide approver stand in for the manager, recorded as an override", () => {
    expect(decideAction("claim", "approve", record(), finance, FINANCE)).toMatchObject({ allowed: true, actingAs: "override" });
  });

  it("never lets an actor decide their own request (INV-SEC-02)", () => {
    expect(decideAction("claim", "approve", record({ employeeManagerId: "e-req" }), requester, MANAGER)).toEqual({ allowed: false, reason: "SEPARATION_OF_DUTIES" });
    expect(decideAction("travel", "financeApprove", record({ status: "manager_approved", employeeId: "e-fin" }), finance, FINANCE)).toEqual({ allowed: false, reason: "SEPARATION_OF_DUTIES" });
  });

  it("keeps the finance stage away from team approvers", () => {
    expect(decideAction("claim", "financeApprove", record({ status: "manager_approved" }), manager, MANAGER)).toEqual({ allowed: false, reason: "FORBIDDEN" });
    expect(decideAction("claim", "reject", record({ status: "manager_approved" }), manager, MANAGER)).toEqual({ allowed: false, reason: "FORBIDDEN" });
  });

  it("requires a different person at finance than at the manager stage", () => {
    const managerApproved = record({ status: "manager_approved", managerApproverMembershipId: "m-fin" });
    expect(decideAction("claim", "financeApprove", managerApproved, finance, FINANCE)).toEqual({ allowed: false, reason: "DISTINCT_APPROVER_REQUIRED" });
    expect(decideAction("claim", "financeApprove", record({ status: "manager_approved", managerApproverMembershipId: "m-mgr" }), finance, FINANCE)).toMatchObject({ allowed: true, to: "approved" });
  });

  it("refuses an edge that does not exist from the current state", () => {
    expect(decideAction("claim", "schedulePayroll", record({ status: "manager_approved" }), finance, FINANCE)).toEqual({ allowed: false, reason: "ILLEGAL_TRANSITION" });
    expect(decideAction("travel", "settle", record({ status: "submitted" }), finance, FINANCE)).toEqual({ allowed: false, reason: "ILLEGAL_TRANSITION" });
  });
});

describe("settlement", () => {
  it("recovers the advance and reports what is still owed either way", () => {
    expect(settlementOf(2_000_000, 2_600_000)).toEqual({ advancePaidMinor: 2_000_000, claimedMinor: 2_600_000, netMinor: 600_000, outcome: "payable", recoveryMinor: 2_000_000 });
    expect(settlementOf(2_000_000, 1_500_000)).toMatchObject({ netMinor: -500_000, outcome: "recoverable" });
    expect(settlementOf(0, 0)).toMatchObject({ outcome: "nil", recoveryMinor: 0 });
  });

  it("closes a payroll period once its run is approved or finalized", () => {
    expect(periodIsOpen([])).toBe(true);
    expect(periodIsOpen(["draft", "calculated"])).toBe(true);
    expect(periodIsOpen(["finalized"])).toBe(false);
    expect(periodIsOpen(["approved"])).toBe(false);
  });
});

describe("exports and uploads", () => {
  it("neutralises spreadsheet formula injection and quotes separators", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("+91 98200")).toBe("'+91 98200");
    expect(csvCell("Taxi, airport")).toBe("\"Taxi, airport\"");
    expect(csvCell(null)).toBe("");
    expect(csvRow(["a", 1, null])).toBe("a,1,");
  });

  it("accepts a receipt only when its bytes match the declared type", () => {
    expect(sniffMatchesMime(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), "application/pdf")).toBe(true);
    expect(sniffMatchesMime(new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), "application/pdf")).toBe(false);
    expect(sniffMatchesMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "image/jpeg")).toBe(true);
    expect(sniffMatchesMime(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), "image/png")).toBe(true);
    expect(sniffMatchesMime(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]), "image/webp")).toBe(true);
    expect(sniffMatchesMime(new Uint8Array([0xff, 0xd8, 0xff]), "text/html")).toBe(false);
  });
});

const row = (overrides: Partial<RecordRow> = {}): RecordRow => ({
  id: "11111111-1111-4111-8111-111111111111", status: "submitted", version: 2, employee_id: "e-req", parent_id: null,
  data: { currency: "INR", title: "Chennai audit", amountMinor: 230_000, lines: [
    { expenseDate: "2026-12-10", category: "meal", amountMinor: 200_000, description: "Team dinner", receiptDocumentId: "r1" },
    { expenseDate: "2026-12-11", category: "fuel_conveyance", amountMinor: 30_000, description: "Cab" },
  ] },
  created_at: "2026-12-10T09:00:00.000Z", updated_at: "2026-12-10T09:00:00.000Z", created_by_membership_id: "m-req",
  employee_code: "E-1", employee_name: "Asha Rao", employee_manager_id: "e-mgr", entity_currency: "INR", ...overrides,
});

describe("views", () => {
  it("evaluates each claim line against the tenant policy", () => {
    const view = toClaimView(row(), { currency: "INR", categoryLimitsMinor: { meal: 150_000 }, limitEnforcement: "flag", receiptRequiredAboveMinor: 50_000 }, manager, MANAGER);
    expect(view.totalMinor).toBe(230_000);
    expect(view.lines[0]).toMatchObject({ overLimit: true, limitMinor: 150_000, issues: ["JUSTIFICATION_REQUIRED"] });
    expect(view.lines[1]).toMatchObject({ receiptRequired: false, issues: [] });
    expect(view.blockingIssues).toBe(1);
    expect(view.availableActions.sort()).toEqual(["approve", "reject", "return"]);
  });

  it("reads a claim raised before line items as its own single line", () => {
    expect(storedLines({ category: "medical", amountMinor: 5000, expenseDate: "2026-11-01", description: "Pharmacy" })).toHaveLength(1);
  });

  it("offers advance disbursal only when an advance was requested", () => {
    const approved = row({ status: "approved", data: { currency: "INR", advanceMinor: 0, estimatedCostMinor: 100_000 } });
    expect(availableActions("travel", approved, finance, FINANCE)).toEqual(["settle"]);
    const withAdvance = row({ status: "approved", data: { currency: "INR", advanceMinor: 40_000, estimatedCostMinor: 100_000 } });
    expect(availableActions("travel", withAdvance, finance, FINANCE).sort()).toEqual(["disburseAdvance", "settle"]);
  });

  it("totals a trip's claims, counting only passed money as passed", () => {
    const totals = claimTotals([
      { status: "approved", amount_minor: 100_000, approved_minor: 80_000 },
      { status: "submitted", amount_minor: 50_000, approved_minor: null },
      { status: "rejected", amount_minor: 999_000, approved_minor: null },
    ]);
    expect(totals).toEqual({ count: 2, pendingCount: 1, claimedMinor: 150_000, passedMinor: 80_000 });
    const view = toTravelView(row({ status: "approved", data: { currency: "INR", advanceMinor: 40_000, estimatedCostMinor: 100_000 } }), totals, requester, EMPLOYEE);
    expect(view.claims).toEqual(totals);
    expect(view.availableActions).toEqual([]);
  });
});
