import { describe, expect, it } from "vitest";
import {
  addDays,
  applicationActionGates,
  applicationActionSchema,
  applySchema,
  completedMonths,
  evaluateEligibility,
  gateStatus,
  ijpCapabilities,
  ijpExternalKey,
  managerClearance,
  postingCommandSchema,
  readRules,
  stageAfter,
  type ApplicationState,
} from "./ijp-rules";

const APPLICANT = "11111111-1111-4111-8111-111111111111";
const MANAGER = "22222222-2222-4222-8222-222222222222";
const RECRUITER = "33333333-3333-4333-8333-333333333333";
const HIRING = "44444444-4444-4444-8444-444444444444";

const state = (over: Partial<ApplicationState> = {}): ApplicationState => ({
  stage: "applied",
  applicantEmployeeId: APPLICANT,
  managerEmployeeId: MANAGER,
  appliedOn: "2026-12-01",
  acknowledgedAt: null,
  managerNoticeDays: 7,
  ...over,
});

const gate = (gates: ReturnType<typeof applicationActionGates>, action: string) => gates.find((entry) => entry.action === action);

describe("IJP dates", () => {
  it("counts whole completed months of service", () => {
    expect(completedMonths("2025-12-08", "2026-12-08")).toBe(12);
    expect(completedMonths("2025-12-09", "2026-12-08")).toBe(11);
    expect(completedMonths("2026-12-09", "2026-12-08")).toBeNull();
    expect(completedMonths(null, "2026-12-08")).toBeNull();
    expect(completedMonths("2026-02-30", "2026-12-08")).toBeNull();
  });

  it("adds calendar days across month ends", () => {
    expect(addDays("2026-12-28", 7)).toBe("2027-01-04");
    expect(addDays("bad", 1)).toBeNull();
  });
});

describe("IJP eligibility", () => {
  const posting = { opensOn: "2026-12-01", closesOn: "2026-12-31", hiringManagerEmployeeId: HIRING, rules: { minTenureMonths: 12, minLastRating: 3, managerNoticeDays: 7 } };

  it("passes an active, tenured, well-rated applicant inside the window", () => {
    const verdict = evaluateEligibility(posting, { employeeId: APPLICANT, status: "active", joiningDate: "2024-01-15", lastRating: 4 }, "2026-12-08");
    expect(verdict.eligible).toBe(true);
    expect(verdict.checks.map((check) => check.rule)).toEqual(["active", "window", "not_hiring_manager", "tenure", "rating"]);
  });

  it("names each failed rule and never treats a missing rating as passing", () => {
    const verdict = evaluateEligibility(posting, { employeeId: APPLICANT, status: "active", joiningDate: "2026-06-01", lastRating: null }, "2026-12-08");
    expect(verdict.eligible).toBe(false);
    expect(verdict.checks.filter((check) => !check.passed).map((check) => check.rule)).toEqual(["tenure", "rating"]);
  });

  it("does not apply rules the posting leaves unset", () => {
    const verdict = evaluateEligibility({ ...posting, rules: { minTenureMonths: null, minLastRating: null, managerNoticeDays: null } }, { employeeId: APPLICANT, status: "active", joiningDate: null, lastRating: null }, "2026-12-08");
    expect(verdict.eligible).toBe(true);
    expect(verdict.checks.some((check) => check.rule === "tenure" || check.rule === "rating")).toBe(false);
  });

  it("refuses the hiring manager, an inactive employee and an application outside the window", () => {
    const hiring = evaluateEligibility(posting, { employeeId: HIRING, status: "active", joiningDate: "2020-01-01", lastRating: 5 }, "2026-12-08");
    expect(hiring.checks.find((check) => check.rule === "not_hiring_manager")?.passed).toBe(false);
    const inactive = evaluateEligibility(posting, { employeeId: APPLICANT, status: "separated", joiningDate: "2020-01-01", lastRating: 5 }, "2026-12-08");
    expect(inactive.checks.find((check) => check.rule === "active")?.passed).toBe(false);
    const late = evaluateEligibility(posting, { employeeId: APPLICANT, status: "active", joiningDate: "2020-01-01", lastRating: 5 }, "2027-01-02");
    expect(late.checks.find((check) => check.rule === "window")?.passed).toBe(false);
  });
});

describe("IJP manager clearance", () => {
  it("waits for the manager inside the notice window, then clears", () => {
    expect(managerClearance(state(), "2026-12-05")).toEqual({ cleared: false, reason: "awaiting_acknowledgement", noticeEndsOn: "2026-12-08" });
    expect(managerClearance(state(), "2026-12-08").reason).toBe("notice_elapsed");
  });

  it("clears on acknowledgement or when no manager is on record", () => {
    expect(managerClearance(state({ acknowledgedAt: "2026-12-02T10:00:00Z" }), "2026-12-02").reason).toBe("acknowledged");
    expect(managerClearance(state({ managerEmployeeId: null }), "2026-12-02").reason).toBe("no_manager");
  });

  it("makes acknowledgement mandatory when no notice window is configured", () => {
    expect(managerClearance(state({ managerNoticeDays: null }), "2027-06-01")).toEqual({ cleared: false, reason: "awaiting_acknowledgement", noticeEndsOn: null });
  });
});

describe("IJP capabilities and action gates", () => {
  const recruiter = { employeeId: RECRUITER, permissions: ["talent.mobility.read", "talent.mobility.write", "talent.mobility.approve"] };
  const manager = { employeeId: MANAGER, permissions: ["talent.mobility.team.read", "talent.mobility.team.approve"] };
  const applicant = { employeeId: APPLICANT, permissions: ["talent.mobility.self.read", "talent.mobility.self.write"] };

  it("derives capabilities from the talent.mobility permission family", () => {
    expect(ijpCapabilities(applicant)).toMatchObject({ read: true, apply: true, recruit: false, manage: false });
    expect(ijpCapabilities({ employeeId: null, permissions: applicant.permissions }).apply).toBe(false);
    expect(ijpCapabilities(recruiter)).toMatchObject({ recruit: true, manage: true, acknowledgeAll: true });
  });

  it("lets the current manager acknowledge, and nobody else on team scope", () => {
    expect(gate(applicationActionGates(state(), manager, "2026-12-02"), "acknowledge")).toEqual({ action: "acknowledge", allowed: true, reason: "ok" });
    const other = { employeeId: "55555555-5555-4555-8555-555555555555", permissions: manager.permissions };
    expect(gate(applicationActionGates(state(), other, "2026-12-02"), "acknowledge")?.reason).toBe("not_manager");
    expect(gate(applicationActionGates(state({ acknowledgedAt: "2026-12-02T00:00:00Z" }), manager, "2026-12-02"), "acknowledge")?.reason).toBe("already_acknowledged");
  });

  it("blocks the recruiter from screening before manager clearance, then allows it", () => {
    expect(gate(applicationActionGates(state(), recruiter, "2026-12-03"), "advance")?.reason).toBe("awaiting_manager");
    expect(gate(applicationActionGates(state({ acknowledgedAt: "2026-12-02T00:00:00Z" }), recruiter, "2026-12-03"), "advance")?.allowed).toBe(true);
    expect(gate(applicationActionGates(state(), manager, "2026-12-03"), "advance")?.reason).toBe("needs_recruiter");
  });

  it("never lets an applicant decide their own application (INV-SEC-02)", () => {
    const selfRecruiter = { employeeId: APPLICANT, permissions: recruiter.permissions };
    const gates = applicationActionGates(state({ stage: "selected", acknowledgedAt: "2026-12-02T00:00:00Z" }), selfRecruiter, "2026-12-03");
    expect(gate(gates, "handoff")?.reason).toBe("self_decision");
    expect(gate(gates, "decline")?.reason).toBe("self_decision");
    const pending = applicationActionGates(state(), { employeeId: APPLICANT, permissions: [...recruiter.permissions, "talent.mobility.team.approve"] }, "2026-12-03");
    expect(gate(pending, "acknowledge")?.reason).toBe("self_decision");
  });

  it("allows handoff only from selected, and withdrawal only by the applicant", () => {
    const cleared = state({ acknowledgedAt: "2026-12-02T00:00:00Z" });
    expect(gate(applicationActionGates({ ...cleared, stage: "interview" }, recruiter, "2026-12-03"), "handoff")?.reason).toBe("not_selected");
    expect(gate(applicationActionGates({ ...cleared, stage: "selected" }, recruiter, "2026-12-03"), "handoff")?.allowed).toBe(true);
    expect(gate(applicationActionGates(cleared, applicant, "2026-12-03"), "withdraw")?.allowed).toBe(true);
    expect(gate(applicationActionGates(cleared, recruiter, "2026-12-03"), "withdraw")?.reason).toBe("not_applicant");
    expect(gate(applicationActionGates({ ...cleared, stage: "handed_off" }, applicant, "2026-12-03"), "withdraw")?.reason).toBe("terminal");
  });

  it("maps gate refusals to 403 for authority and 409 for state", () => {
    expect(gateStatus("needs_recruiter")).toBe(403);
    expect(gateStatus("self_decision")).toBe(403);
    expect(gateStatus("awaiting_manager")).toBe(409);
    expect(gateStatus("terminal")).toBe(409);
  });

  it("walks the stage machine", () => {
    expect(stageAfter("advance", "applied")).toBe("screening");
    expect(stageAfter("advance", "interview")).toBe("selected");
    expect(stageAfter("acknowledge", "screening")).toBe("screening");
    expect(stageAfter("handoff", "selected")).toBe("handed_off");
    expect(stageAfter("decline", "screening")).toBe("declined");
    expect(stageAfter("withdraw", "applied")).toBe("withdrawn");
  });
});

describe("IJP request contracts", () => {
  it("rejects a posting window that closes before it opens", () => {
    const result = postingCommandSchema.safeParse({ action: "open", requisitionId: HIRING, opensOn: "2026-12-10", closesOn: "2026-12-01", targetLocation: "Pune", eligibility: { minTenureMonths: null, minLastRating: null, managerNoticeDays: null } });
    expect(result.success).toBe(false);
  });

  it("requires a meaningful statement and a decline reason", () => {
    expect(applySchema.safeParse({ requisitionId: HIRING, statement: "short" }).success).toBe(false);
    expect(applicationActionSchema.safeParse({ action: "decline", version: 1, reason: "no" }).success).toBe(false);
    expect(applicationActionSchema.safeParse({ action: "handoff", version: 2, effectiveDate: "2027-01-01", developmentPlan: "Shadow the plant head for a month." }).success).toBe(true);
  });

  it("reads stored rules defensively and keys applications per requisition and employee", () => {
    expect(readRules({ minTenureMonths: "12", minLastRating: 3 })).toEqual({ minTenureMonths: null, minLastRating: 3, managerNoticeDays: null });
    expect(ijpExternalKey("r", "e")).toBe("IJP:r:e");
  });
});
