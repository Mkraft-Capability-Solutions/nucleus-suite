import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FieldVisit } from "@/lib/field-visits/visits";
import { checkInSchema } from "@/lib/validations/field-visits";
import type { Access } from "@/server/platform/access";

const repo = vi.hoisted(() => ({ insertVisit: vi.fn(), readDayVisits: vi.fn(), readEmployeeNames: vi.fn(), readTenantTimeZone: vi.fn(), readVisit: vi.fn(), updateVisit: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("./repository", () => repo);
vi.mock("@/server/platform/access", async () => {
  const { HttpError } = await vi.importActual<typeof import("@/server/platform/http")>("@/server/platform/http");
  return {
    enforce: (context: { permissions: string[] }, action: string) => {
      if (!context.permissions.includes(action)) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "denied" });
    },
  };
});

const { checkInVisit, groupTeam, listFieldVisits, planTransition, transitionVisit } = await import("./service");

const EMP = "11111111-1111-4111-8111-111111111111";
const REPORT = "33333333-3333-4333-8333-333333333333";
const VISIT = "44444444-4444-4444-8444-444444444444";
const NOW = new Date("2026-12-08T06:00:00.000Z");
const SELF = ["workforce.field.self.read", "workforce.field.self.write"];
const MANAGER = [...SELF, "workforce.field.team.read", "workforce.field.team.approve"];
const GEO = { lat: 18.7606, lng: 73.8636, accuracyM: 12 };

function accessWith(permissions: string[], employeeId: string | null = EMP): Access {
  return { tenantId: "t-1", context: { actorUserId: "u-1", membershipId: "m-1", tenantId: "t-1", employeeId, permissions, roles: [] } } as unknown as Access;
}
const visit = (over: Partial<FieldVisit> = {}): FieldVisit => ({
  id: VISIT, version: 1, status: "checked_in", employeeId: EMP, visitDate: "2026-12-08", clientName: "Bharat Forge", siteName: "Chakan Works", siteAddress: null,
  purpose: "Quality audit", notes: null, checkInAt: "2026-12-08T04:30:00.000Z", checkIn: GEO, checkOutAt: null, checkOut: null, outcome: null,
  durationMinutes: null, reviewReason: null, reviewedAt: null, createdByViewer: true, ...over,
});
const actor = { employeeId: EMP, membershipId: "m-1" };
const checkIn = { clientName: "Bharat Forge", siteName: "Chakan Works", purpose: "Quality audit", geo: GEO };

beforeEach(() => {
  for (const fn of Object.values(repo)) fn.mockReset();
  repo.readTenantTimeZone.mockResolvedValue("Asia/Kolkata");
  repo.readEmployeeNames.mockResolvedValue([{ id: REPORT, name: "Asha Rao", employeeCode: "E-102" }]);
});

describe("check-in schema", () => {
  it("requires_client_site_purpose_and_valid_coordinates", () => {
    expect(checkInSchema.safeParse(checkIn).success).toBe(true);
    expect(checkInSchema.safeParse({ ...checkIn, clientName: "" }).success).toBe(false);
    expect(checkInSchema.safeParse({ ...checkIn, geo: { lat: 91, lng: 0 } }).success).toBe(false);
    expect(checkInSchema.safeParse({ clientName: "A B", siteName: "Site", purpose: "Audit" }).success).toBe(false);
  });
});

describe("listFieldVisits (RBAC)", () => {
  it("denies_roles_without_field_permissions", async () => {
    await expect(listFieldVisits(accessWith([]), { view: "mine" }, NOW)).rejects.toMatchObject({ status: 403 });
  });

  it("keeps_self_scoped_staff_out_of_the_team_view", async () => {
    await expect(listFieldVisits(accessWith(SELF), { view: "team" }, NOW)).rejects.toMatchObject({ status: 403 });
    expect(repo.readDayVisits).not.toHaveBeenCalled();
  });

  it("defaults_to_today_in_the_organisation_time_zone_and_summarises_the_day", async () => {
    repo.readDayVisits.mockResolvedValue([visit()]);
    const day = await listFieldVisits(accessWith(SELF), { view: "mine" }, NOW);
    expect(repo.readDayVisits).toHaveBeenCalledWith(expect.anything(), { scope: "self", date: "2026-12-08", view: "mine" });
    expect(day).toMatchObject({ view: "mine", today: "2026-12-08", summary: { visits: 1, openVisitId: VISIT, onSiteMinutes: 90 } });
  });

  it("groups_the_team_day_by_employee_for_a_manager", async () => {
    repo.readDayVisits.mockResolvedValue([visit({ employeeId: REPORT, createdByViewer: false })]);
    const day = await listFieldVisits(accessWith(MANAGER), { view: "team", date: "2026-12-07" }, NOW);
    expect(repo.readDayVisits).toHaveBeenCalledWith(expect.anything(), { scope: "team", date: "2026-12-07", view: "team" });
    expect(day.view === "team" && day.members.map((member) => member.name)).toEqual(["Asha Rao"]);
  });
});

describe("checkInVisit", () => {
  it("needs_the_write_scope_and_an_employee_record", async () => {
    await expect(checkInVisit(accessWith(["workforce.field.self.read"]), checkIn, "k", "r", NOW)).rejects.toMatchObject({ status: 403 });
    await expect(checkInVisit(accessWith(["workforce.field.write"], null), checkIn, "k", "r", NOW)).rejects.toMatchObject({ code: "EMPLOYEE_LINK_REQUIRED" });
  });

  it("stamps_the_local_visit_date_and_server_time", async () => {
    repo.insertVisit.mockResolvedValue({ response: { id: VISIT, version: 1 }, conflict: false });
    await checkInVisit(accessWith(SELF), checkIn, "key-1", "req-1", new Date("2026-12-08T20:00:00.000Z"));
    expect(repo.insertVisit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      employeeId: EMP, key: "key-1", data: expect.objectContaining({ visitDate: "2026-12-09", checkInAt: "2026-12-08T20:00:00.000Z", checkInLat: GEO.lat, checkInAccuracyM: 12 }),
    }));
  });

  it("refuses_a_second_open_visit_and_a_reused_key", async () => {
    repo.insertVisit.mockResolvedValue(null);
    await expect(checkInVisit(accessWith(SELF), checkIn, "k", "r", NOW)).rejects.toMatchObject({ code: "OPEN_VISIT_EXISTS" });
    repo.insertVisit.mockResolvedValue({ response: {}, conflict: true });
    await expect(checkInVisit(accessWith(SELF), checkIn, "k", "r", NOW)).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
  });
});

describe("planTransition", () => {
  it("checks_out_with_location_outcome_and_time_on_site", () => {
    const plan = planTransition(visit(), "check-out", { version: 1, outcome: "follow_up", geo: GEO }, actor, NOW);
    expect(plan).toMatchObject({ to: "completed", version: 1, review: false, patch: { outcome: "follow_up", durationMinutes: 90, checkOutAt: NOW.toISOString(), checkOutLat: GEO.lat } });
  });

  it("lets_only_the_visitor_check_out_or_cancel", () => {
    expect(() => planTransition(visit({ employeeId: REPORT, createdByViewer: false }), "cancel", { version: 1, reason: "Client away" }, actor, NOW)).toThrow(expect.objectContaining({ status: 403 }));
  });

  it("never_lets_a_reviewer_review_their_own_visit", () => {
    expect(() => planTransition(visit({ status: "completed" }), "verify", { version: 1 }, actor, NOW)).toThrow(expect.objectContaining({ code: "SEPARATION_OF_DUTIES" }));
  });

  it("requires_a_reason_to_flag_and_the_right_state_and_version", () => {
    const theirs = visit({ employeeId: REPORT, createdByViewer: false, status: "completed" });
    expect(() => planTransition(theirs, "flag", { version: 1 }, actor, NOW)).toThrow(expect.objectContaining({ status: 400 }));
    expect(planTransition(theirs, "flag", { version: 1, reason: "Location far from the site" }, actor, NOW)).toMatchObject({ to: "flagged", review: true });
    expect(() => planTransition(theirs, "verify", { version: 2 }, actor, NOW)).toThrow(expect.objectContaining({ code: "VERSION_CONFLICT" }));
    expect(() => planTransition(visit({ employeeId: REPORT, createdByViewer: false }), "verify", { version: 1 }, actor, NOW)).toThrow(expect.objectContaining({ code: "VISIT_STATE" }));
  });
});

describe("transitionVisit", () => {
  it("reviews_need_the_approve_scope", async () => {
    await expect(transitionVisit(accessWith(SELF), VISIT, "verify", { version: 1 }, "k", "r", NOW)).rejects.toMatchObject({ status: 403 });
    expect(repo.readVisit).not.toHaveBeenCalled();
  });

  it("hides_visits_outside_the_scope", async () => {
    repo.readVisit.mockResolvedValue(null);
    await expect(transitionVisit(accessWith(MANAGER), VISIT, "verify", { version: 1 }, "k", "r", NOW)).rejects.toMatchObject({ status: 404 });
  });

  it("writes_the_planned_change_with_the_reviewer_scope", async () => {
    repo.readVisit.mockResolvedValue(visit({ employeeId: REPORT, createdByViewer: false, status: "completed" }));
    repo.updateVisit.mockResolvedValue({ response: { id: VISIT, version: 2, status: "verified" }, conflict: false });
    const result = await transitionVisit(accessWith(MANAGER), VISIT, "verify", { version: 1, reason: "Matches the client log" }, "k", "r", NOW);
    expect(result).toMatchObject({ status: "verified" });
    expect(repo.updateVisit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ id: VISIT, version: 1, to: "verified", from: ["completed", "flagged"], scope: "team", review: true, action: "verify" }));
  });

  it("replays_a_retried_request_after_the_visit_already_moved", async () => {
    repo.readVisit.mockResolvedValue(visit({ status: "completed", version: 2 }));
    repo.updateVisit.mockResolvedValue({ response: { id: VISIT, version: 2, status: "completed" }, conflict: false });
    const result = await transitionVisit(accessWith(SELF), VISIT, "check-out", { version: 1, outcome: "completed", geo: GEO }, "same-key", "r", NOW);
    expect(result).toMatchObject({ status: "completed" });
  });
});

describe("groupTeam", () => {
  it("sorts_members_by_name", () => {
    const members = groupTeam([visit({ employeeId: "b" }), visit({ employeeId: "a", id: "v2" })], [{ id: "a", name: "Zoya", employeeCode: null }, { id: "b", name: "Arun", employeeCode: null }], NOW);
    expect(members.map((member) => member.name)).toEqual(["Arun", "Zoya"]);
  });
});
