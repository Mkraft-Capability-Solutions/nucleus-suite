import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Access } from "@/server/platform/access";

const repo = vi.hoisted(() => ({
  insertApplication: vi.fn(),
  selectApplicant: vi.fn(),
  selectApplications: vi.fn(),
  selectPostable: vi.fn(),
  selectPostings: vi.fn(),
  selectRequisitionForPosting: vi.fn(),
  selectRequisitionVersion: vi.fn(),
  updateApplication: vi.fn(),
  writePosting: vi.fn(),
}));
const ops = vi.hoisted(() => ({ mutateOperationalRecord: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("./ijp-repository", () => repo);
vi.mock("@/server/workflows/operational-service", () => ops);
vi.mock("@/server/platform/access", () => ({
  enforce: (context: { permissions: readonly string[] }, action: string) => {
    if (!context.permissions.includes(action)) throw Object.assign(new Error("FORBIDDEN"), { status: 403 });
  },
}));

const { actOnApplication, applyForInternalJob, commandPosting, loadInternalJobBoard } = await import("./ijp-service");

const TENANT = "00000000-0000-4000-8000-000000000001";
const APPLICANT = "11111111-1111-4111-8111-111111111111";
const MANAGER = "22222222-2222-4222-8222-222222222222";
const RECRUITER = "33333333-3333-4333-8333-333333333333";
const REQ = "44444444-4444-4444-8444-444444444444";
const APP = "55555555-5555-4555-8555-555555555555";

function access(employeeId: string | null, permissions: string[]): Access {
  return { tenantId: TENANT, context: { tenantId: TENANT, actorUserId: "u", membershipId: "66666666-6666-4666-8666-666666666666", employeeId, permissions, roles: [] } } as Access;
}

const applicantAccess = access(APPLICANT, ["talent.mobility.self.read", "talent.mobility.self.write"]);
const managerAccess = access(MANAGER, ["talent.mobility.team.read", "talent.mobility.team.approve"]);
const recruiterAccess = access(RECRUITER, ["talent.mobility.read", "talent.mobility.write", "talent.mobility.approve"]);

const isoToday = new Date().toISOString().slice(0, 10);
const openPosting = { internal_posting: { status: "open", opensOn: "2000-01-01", closesOn: "2999-12-31", targetLocation: "Pune Plant", eligibility: { minTenureMonths: 12, minLastRating: 3, managerNoticeDays: 7 } }, status: "approved", code: "REQ-2026-014", designation: "Process Engineer" };

function applicationRow(over: Record<string, unknown> = {}, data: Record<string, unknown> = {}) {
  return {
    id: APP, employee_id: APPLICANT, reference_id: REQ, status: "applied",
    data: { version: 1, appliedOn: isoToday, statement: "I want to grow into process engineering.", managerEmployeeId: MANAGER, managerNoticeDays: 7, targetLocation: "Pune Plant", eligibility: [], acknowledgement: null, history: [], ...data },
    created_at: new Date(), updated_at: new Date(), requisition_attributes: openPosting, department_name: "Manufacturing Engineering",
    employee_code: "EMP-1", first_name: "Asha", last_name: "Rao", designation: "Technician", current_department: "Maintenance", manager_name: "Vikram Shah", mobility_status: null,
    ...over,
  };
}

describe("internal job board service", () => {
  beforeEach(() => {
    Object.values(repo).forEach((mock) => mock.mockReset());
    ops.mutateOperationalRecord.mockReset();
  });

  it("refuses a caller without any talent.mobility permission", async () => {
    await expect(loadInternalJobBoard(access(APPLICANT, ["employee.read"]))).rejects.toMatchObject({ status: 403 });
  });

  it("shows an employee only open postings, with their own eligibility verdict and own applications", async () => {
    repo.selectPostings.mockResolvedValue([
      { id: REQ, attributes: openPosting, hiring_manager_employee_id: RECRUITER, department_name: "Manufacturing Engineering", hiring_manager_name: "R", hiring_manager_location: "Pune", applicant_count: 4 },
      { id: "77777777-7777-4777-8777-777777777777", attributes: { internal_posting: { ...openPosting.internal_posting, status: "closed" } }, hiring_manager_employee_id: null, department_name: "", hiring_manager_name: null, hiring_manager_location: null, applicant_count: 0 },
    ]);
    repo.selectApplicant.mockResolvedValue({ id: APPLICANT, status: "active", joining_date: "2020-01-01", manager_employee_id: MANAGER, last_rating: "4" });
    repo.selectApplications.mockResolvedValue([applicationRow()]);
    const board = await loadInternalJobBoard(applicantAccess);
    expect(repo.selectPostable).not.toHaveBeenCalled();
    expect(repo.selectApplications).toHaveBeenCalledWith(applicantAccess, "self", APPLICANT);
    expect(board.jobs).toHaveLength(1);
    expect(board.jobs[0]?.applicantCount).toBeNull();
    expect(board.jobs[0]?.myEligibility?.eligible).toBe(true);
    expect(board.jobs[0]?.myApplicationId).toBe(APP);
  });

  it("scopes a manager to their reports' applications", async () => {
    repo.selectPostings.mockResolvedValue([]);
    repo.selectApplications.mockResolvedValue([]);
    await loadInternalJobBoard(managerAccess);
    expect(repo.selectApplications).toHaveBeenCalledWith(managerAccess, "team", MANAGER);
  });

  it("requires an employee link and the apply permission", async () => {
    await expect(applyForInternalJob(access(null, ["talent.mobility.self.write"]), { requisitionId: REQ, statement: "x".repeat(30) }, "r")).rejects.toMatchObject({ code: "EMPLOYEE_LINK_REQUIRED" });
    await expect(applyForInternalJob(managerAccess, { requisitionId: REQ, statement: "x".repeat(30) }, "r")).rejects.toMatchObject({ status: 403 });
  });

  it("rejects an ineligible applicant with the failed rules", async () => {
    repo.selectRequisitionForPosting.mockResolvedValue({ id: REQ, attributes: openPosting, hiring_manager_employee_id: RECRUITER });
    repo.selectApplicant.mockResolvedValue({ id: APPLICANT, status: "active", joining_date: isoToday, manager_employee_id: MANAGER, last_rating: null });
    await expect(applyForInternalJob(applicantAccess, { requisitionId: REQ, statement: "x".repeat(30) }, "r")).rejects.toMatchObject({
      status: 422, code: "IJP_NOT_ELIGIBLE", details: [{ field: "tenure", issue: "ineligible_tenure" }, { field: "rating", issue: "ineligible_rating" }],
    });
    expect(repo.insertApplication).not.toHaveBeenCalled();
  });

  it("records the manager on the application and refuses a second application", async () => {
    repo.selectRequisitionForPosting.mockResolvedValue({ id: REQ, attributes: openPosting, hiring_manager_employee_id: RECRUITER });
    repo.selectApplicant.mockResolvedValue({ id: APPLICANT, status: "active", joining_date: "2019-04-01", manager_employee_id: MANAGER, last_rating: 4 });
    repo.insertApplication.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    const created = await applyForInternalJob(applicantAccess, { requisitionId: REQ, statement: "x".repeat(30) }, "r");
    expect(created.stage).toBe("applied");
    const args = repo.insertApplication.mock.calls[0]?.[1] as { externalKey: string; data: { managerEmployeeId: string }; outbox: { payload: { managerEmployeeId: string } } };
    expect(args.externalKey).toBe(`IJP:${REQ}:${APPLICANT}`);
    expect(args.data.managerEmployeeId).toBe(MANAGER);
    expect(args.outbox.payload.managerEmployeeId).toBe(MANAGER);
    await expect(applyForInternalJob(applicantAccess, { requisitionId: REQ, statement: "x".repeat(30) }, "r")).rejects.toMatchObject({ status: 409, code: "IJP_ALREADY_APPLIED" });
  });

  it("lets the manager acknowledge and blocks the recruiter until then", async () => {
    repo.selectApplications.mockResolvedValue([applicationRow()]);
    repo.updateApplication.mockResolvedValue(true);
    await expect(actOnApplication(recruiterAccess, APP, { action: "advance", version: 1 }, "k", "r")).rejects.toMatchObject({ status: 409, code: "IJP_AWAITING_MANAGER" });
    const result = await actOnApplication(managerAccess, APP, { action: "acknowledge", version: 1, comment: "Supportive." }, "k", "r");
    expect(result.stage).toBe("applied");
    const update = repo.updateApplication.mock.calls[0]?.[1] as { data: { acknowledgement: { comment: string } }; status: string };
    expect(update.data.acknowledgement.comment).toBe("Supportive.");
  });

  it("refuses a stale version", async () => {
    repo.selectApplications.mockResolvedValue([applicationRow({}, { acknowledgement: { at: "2026-12-01T00:00:00Z" } })]);
    await expect(actOnApplication(recruiterAccess, APP, { action: "advance", version: 3 }, "k", "r")).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
  });

  it("hands a selected applicant to the mobility workflow (create then submit)", async () => {
    repo.selectApplications.mockResolvedValue([applicationRow({ status: "selected" }, { version: 4, acknowledgement: { at: "2026-12-01T00:00:00Z" } })]);
    repo.updateApplication.mockResolvedValue(true);
    ops.mutateOperationalRecord.mockResolvedValueOnce({ id: "88888888-8888-4888-8888-888888888888", version: 1, status: "draft" }).mockResolvedValueOnce({ status: "submitted" });
    const result = await actOnApplication(recruiterAccess, APP, { action: "handoff", version: 4, effectiveDate: "2027-01-01", developmentPlan: "Two-week overlap with the outgoing engineer." }, "key-1", "r");
    expect(result).toEqual({ id: APP, stage: "handed_off", mobilityRequestId: "88888888-8888-4888-8888-888888888888" });
    expect(ops.mutateOperationalRecord).toHaveBeenNthCalledWith(1, recruiterAccess, "mobility", expect.objectContaining({ action: "create", key: "key-1:create", input: expect.objectContaining({ employeeId: APPLICANT, targetRole: "Process Engineer", targetDepartment: "Manufacturing Engineering", targetLocation: "Pune Plant" }) }));
    expect(ops.mutateOperationalRecord).toHaveBeenNthCalledWith(2, recruiterAccess, "mobility", expect.objectContaining({ action: "submit", key: "key-1:submit" }));
  });

  it("only lets talent.mobility.write open a posting, and only on an approved requisition", async () => {
    const command = { action: "open" as const, requisitionId: REQ, opensOn: "2026-12-01", closesOn: "2026-12-31", targetLocation: "Pune", eligibility: { minTenureMonths: null, minLastRating: null, managerNoticeDays: null } };
    await expect(commandPosting(managerAccess, command, "r")).rejects.toMatchObject({ status: 403 });
    repo.selectRequisitionForPosting.mockResolvedValue({ id: REQ, attributes: { status: "draft" }, hiring_manager_employee_id: null });
    repo.selectRequisitionVersion.mockResolvedValue(2);
    await expect(commandPosting(recruiterAccess, command, "r")).rejects.toMatchObject({ code: "IJP_REQUISITION_NOT_APPROVED" });
    repo.selectRequisitionForPosting.mockResolvedValue({ id: REQ, attributes: { status: "approved" }, hiring_manager_employee_id: null });
    repo.writePosting.mockResolvedValue(true);
    await expect(commandPosting(recruiterAccess, command, "r")).resolves.toEqual({ id: REQ, status: "open" });
    expect(repo.writePosting).toHaveBeenCalledWith(recruiterAccess, expect.objectContaining({ expectedVersion: 2 }));
  });
});
