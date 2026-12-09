import { expect, test, type APIRequestContext, type APIResponse } from "@playwright/test";
import { bodyOf, getJson, isoDate, postJson, recordManifest, readManifest, roleFromProject, roleReady, runId, weekStart } from "./support/nucleus";

/**
 * Feeds the HR admin's tenant through the app's real endpoints so validation, policy and audit logic run.
 * Idempotent-safe: every created row carries the run id (or is recorded in reports/.auth/08_seed_manifest.json)
 * and each step looks up what an earlier attempt of the same run already created before writing again.
 */
const RUN = runId();
type Row = Record<string, unknown> & { id: string };
type Collection = { data?: Row[]; meta?: Record<string, unknown> };
type Single = { data?: Row };

const state: { employeeId?: string; requisitionId?: string; candidateId?: string; applicationId?: string; leaveId?: string } = {};

test.describe.configure({ mode: "serial" });

test.beforeEach(({}, testInfo) => {
  const role = roleFromProject(testInfo.project.name);
  test.skip(role !== "HRADMIN", "seed runs only in the hradmin project");
  test.skip(!roleReady("HRADMIN"), "HRADMIN credentials not provided or sign-in failed");
});

async function created(response: APIResponse, label: string): Promise<Row> {
  const body = await bodyOf(response);
  expect(response.status(), `${label}: ${JSON.stringify(body).slice(0, 400)}`).toBeLessThan(500);
  expect([200, 201], `${label}: ${JSON.stringify(body).slice(0, 400)}`).toContain(response.status());
  const data = (body as Single).data;
  expect(data?.id, `${label} returns an id`).toBeTruthy();
  return data as Row;
}

async function list(request: APIRequestContext, url: string): Promise<Row[]> {
  const { status, body } = await getJson<Collection>(request, url);
  expect(status, `GET ${url}`).toBeLessThan(500);
  return Array.isArray(body?.data) ? body.data : [];
}

const fromManifest = (name: string): string | undefined => readManifest()[name]?.id;

test("NS-SEED-001 resolve a target employee and approved requisition", async ({ request }) => {
  const employees = await list(request, "/api/v1/people?pageSize=50");
  expect(employees.length, "tenant has employees").toBeGreaterThan(0);
  const active = employees.find((row) => String(row.status ?? "").toLowerCase() === "active") ?? employees[0];
  state.employeeId = active?.id;
  const requisitions = await list(request, "/api/v1/requisitions");
  state.requisitionId = requisitions.find((row) => row.status === "approved")?.id;
});

test("NS-SEED-002 candidate create (or reuse run candidate)", async ({ request }) => {
  const name = `NS ${RUN} Candidate`;
  const existing = (await list(request, "/api/v1/candidates")).find((row) => row.name === name);
  if (existing) {
    state.candidateId = existing.id;
  } else {
    const row = await created(await postJson(request, "/api/v1/candidates", { name, email: `${RUN.toLowerCase()}@example.test`, source: "referral" }), "candidate");
    state.candidateId = row.id;
  }
  recordManifest("candidate", { id: state.candidateId as string, table: "candidates", note: name });
});

test("NS-SEED-003 application submit and advance to screening", async ({ request }) => {
  test.skip(!state.requisitionId, "no approved requisition in the tenant");
  test.skip(!state.candidateId, "candidate step did not run");
  const prior = (await list(request, `/api/v1/applications?candidateId=${state.candidateId}`))[0];
  if (prior) {
    state.applicationId = prior.id;
  } else {
    const resume = await created(
      await postJson(request, `/api/v1/candidates/${state.candidateId}/resume`, {
        title: `Resume ${RUN}`,
        mimeType: "text/plain",
        contentBase64: Buffer.from(`Candidate ${RUN}\nSkills: TypeScript, Postgres\nExperience: 5 years`).toString("base64"),
      }),
      "resume",
    );
    const application = await created(
      await postJson(request, "/api/v1/applications", { requisitionId: state.requisitionId, candidateId: state.candidateId, extractionId: resume.id, consent: true }),
      "application",
    );
    state.applicationId = application.id;
  }
  recordManifest("application", { id: state.applicationId as string, table: "applications" });
  const advance = await postJson(request, `/api/v1/applications/${state.applicationId}/advance`, { to: "screening" });
  expect(advance.status(), "advance").toBeLessThan(500);
  // 409 = already past screening on a re-run of the same run id.
  expect([200, 201, 409]).toContain(advance.status());
});

test("NS-SEED-004 offer draft", async ({ request }) => {
  test.skip(!state.applicationId, "no application");
  if (fromManifest("offer")) return;
  const offer = await created(
    await postJson(request, "/api/v1/offers", { applicationId: state.applicationId, basicMinor: 6_000_000, currency: "INR", joiningDate: isoDate(30) }),
    "offer",
  );
  recordManifest("offer", { id: offer.id, table: "offers" });
});

test("NS-SEED-005 onboarding start", async ({ request }) => {
  test.skip(!state.employeeId, "no employee");
  const response = await postJson(request, "/api/v1/onboarding/instances", { employeeId: state.employeeId });
  expect(response.status(), "onboarding").toBeLessThan(500);
  if (response.status() === 409) {
    const existing = (await list(request, "/api/v1/onboarding/instances")).find((row) => row.employeeId === state.employeeId);
    expect(existing, "existing onboarding instance").toBeTruthy();
    recordManifest("onboarding", { id: (existing as Row).id, table: "onboarding_instances", note: "pre-existing" });
    return;
  }
  const row = await created(response, "onboarding");
  recordManifest("onboarding", { id: row.id, table: "onboarding_instances" });
});

test("NS-SEED-006 leave apply and approve", async ({ request }) => {
  test.skip(!state.employeeId, "no employee");
  const reason = `NS ${RUN} leave`;
  let leaveId = fromManifest("leave");
  if (!leaveId) {
    // A far-future weekday keyed by the run id keeps re-runs from overlapping each other.
    const offset = 120 + (Number.parseInt(RUN.slice(-4), 10) % 200);
    let day = isoDate(offset);
    while ([0, 6].includes(new Date(`${day}T00:00:00Z`).getUTCDay())) day = isoDate(offset + 1);
    const row = await created(
      await postJson(request, "/api/v1/leave-requests", { employeeId: state.employeeId, leaveType: "CL", startsOn: day, endsOn: day, days: 1, reason }),
      "leave apply",
    );
    leaveId = row.id;
    recordManifest("leave", { id: leaveId, table: "leave_requests", note: reason });
  }
  state.leaveId = leaveId;
  const decide = await postJson(request, `/api/v1/leave-requests/${leaveId}/decide`, { approve: true, comment: `Approved ${RUN}` }, `${RUN}-leave-decide`);
  expect(decide.status(), "leave decide").toBeLessThan(500);
  expect([200, 201, 409]).toContain(decide.status());
});

test("NS-SEED-007 attendance self punch in", async ({ request }) => {
  const response = await postJson(request, "/api/v1/attendance/punches/me", { direction: "in", remark: RUN }, `${RUN}-punch-in`);
  const body = await bodyOf(response);
  expect(response.status(), JSON.stringify(body).slice(0, 300)).toBeLessThan(500);
  test.skip(response.status() === 403 || response.status() === 422, "HR admin has no linked employee / punch policy");
  const row = await created(response, "punch");
  recordManifest("punch", { id: row.id, table: "attendance_punches", note: "id = employeeId:workDate" });
});

test("NS-SEED-008 weekly timesheet submit", async ({ request }) => {
  test.skip(!state.employeeId, "no employee");
  const response = await postJson(request, "/api/v1/attendance/timesheets/submit", { employeeId: state.employeeId, weekStart: weekStart(-1), notes: `NS ${RUN} timesheet` }, `${RUN}-timesheet`);
  expect(response.status(), "timesheet").toBeLessThan(500);
  if (response.status() === 409) return;
  const row = await created(response, "timesheet");
  recordManifest("timesheet", { id: row.id, table: "attendance_entries" });
});

test("NS-SEED-009 announcement publish", async ({ request }) => {
  const title = `NS ${RUN} announcement`;
  const row = await created(await postJson(request, "/api/v1/announcements", { title, body: `Seeded by the Nucleus suite run ${RUN}.`, audience: "all", kind: "management" }, `${RUN}-announce`), "announcement");
  recordManifest("announcement", { id: row.id, table: "feed_posts", note: title });
});

test("NS-SEED-010 gate pass request", async ({ request }) => {
  test.skip(!state.employeeId, "no employee");
  const reason = `NS ${RUN} gate pass`;
  const row = await created(
    await postJson(request, "/api/v1/gate-passes", { employeeId: state.employeeId, date: isoDate(1), fromTime: "14:00", toTime: "16:00", minutes: 120, reason }, `${RUN}-gatepass`),
    "gate pass",
  );
  recordManifest("gatePass", { id: row.id, table: "gate_passes", note: reason });
});

test("NS-SEED-011 helpdesk ticket raise", async ({ request }) => {
  const { body } = await getJson<Collection>(request, "/api/v1/helpdesk/tickets?pageSize=5");
  const categories = (body?.meta?.categories as Array<{ value: string }> | undefined) ?? [];
  expect(categories.length, "helpdesk categories").toBeGreaterThan(0);
  const subject = `NS ${RUN} ticket`;
  const response = await postJson(request, "/api/v1/helpdesk/tickets", { category: categories[0]?.value, priority: "medium", subject, description: `Seeded ticket for run ${RUN}.` }, `${RUN}-ticket`);
  expect(response.status()).toBeLessThan(500);
  test.skip(response.status() === 422, "HR admin has no linked employee profile");
  const row = await created(response, "ticket");
  recordManifest("ticket", { id: row.id, table: "helpdesk_tickets", note: subject });
});

test("NS-SEED-012 employee movement (role change)", async ({ request }) => {
  test.skip(!state.employeeId, "no employee");
  const companies = await getJson<{ data?: Array<{ id: string }> }>(request, "/api/v1/organization/companies");
  const companyId = companies.body?.data?.[0]?.id;
  test.skip(!companyId, "tenant has no companies");
  const remarks = `NS ${RUN} movement`;
  const response = await postJson(
    request,
    `/api/v1/employees/${state.employeeId}/movements`,
    { movementType: "ROLE_CHANGE", toCompanyId: companyId, toDesignation: `Analyst ${RUN}`, effectiveDate: isoDate(0), remarks },
    `${RUN}-movement`,
  );
  const body = await bodyOf(response);
  expect(response.status(), JSON.stringify(body).slice(0, 400)).toBeLessThan(500);
  expect([200, 201], JSON.stringify(body).slice(0, 400)).toContain(response.status());
  const data = (body as { data?: { id?: string } }).data;
  recordManifest("movement", { id: data?.id ?? state.employeeId, table: "employment_movement_logs", note: remarks });
});
