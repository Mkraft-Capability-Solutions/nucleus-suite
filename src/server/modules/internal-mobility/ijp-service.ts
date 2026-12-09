import "server-only";

import { randomUUID } from "node:crypto";
import { enforce, type Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { mutateOperationalRecord } from "@/server/workflows/operational-service";
import {
  applicationActionGates,
  evaluateEligibility,
  gateStatus,
  IJP_PERMISSION,
  ijpCapabilities,
  ijpExternalKey,
  isStage,
  managerClearance,
  readRules,
  stageAfter,
  type ApplicantFacts,
  type ApplicationActionInput,
  type ApplicationState,
  type ApplyInput,
  type EligibilityCheck,
  type EligibilityRules,
  type EligibilityVerdict,
  type IjpActionGate,
  type IjpCapabilities,
  type IjpStage,
  type IjpViewer,
  type ManagerClearance,
  type PostingCommand,
} from "./ijp-rules";
import {
  insertApplication,
  selectApplicant,
  selectApplications,
  selectPostable,
  selectPostings,
  selectRequisitionForPosting,
  selectRequisitionVersion,
  updateApplication,
  writePosting,
  type ApplicantRow,
  type ApplicationRow,
  type ApplicationScope,
  type PostingRow,
} from "./ijp-repository";

/**
 * Internal job postings — service layer (handler -> service -> repository).
 *
 * Authorization uses the existing `talent.mobility` permission family:
 *  - read the board: `talent.mobility.read` | `.team.read` | `.self.read`
 *  - apply / withdraw (own applications): `talent.mobility.self.write` | `.write`, with a linked employee
 *  - acknowledge as the current manager: `talent.mobility.team.approve` (own reports) | `.approve` (any)
 *  - recruiter pipeline, advance, decline, hand off: `talent.mobility.approve`
 *  - post / close an internal job: `talent.mobility.write`
 * Nobody decides their own application (INV-SEC-02). Every write is audited and emits an outbox event in the same
 * transaction; the route handler wraps each POST in an Idempotency-Key.
 */

const today = (): string => new Date().toISOString().slice(0, 10);

function viewerOf(access: Access): IjpViewer {
  return { employeeId: access.context.employeeId ?? null, permissions: access.context.permissions };
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function iso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return value instanceof Date ? value.toISOString() : String(value);
}

function fullName(first: string | null, last: string | null): string | null {
  const name = `${first ?? ""} ${last ?? ""}`.trim();
  return name.length > 0 ? name : null;
}

function numeric(value: number | string | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export type InternalPosting = {
  status: "open" | "closed";
  opensOn: string;
  closesOn: string;
  targetLocation: string;
  summary: string | null;
  rules: EligibilityRules;
  postedAt: string | null;
};

function readPosting(attributes: Record<string, unknown>): InternalPosting | null {
  const raw = attributes.internal_posting;
  if (typeof raw !== "object" || raw === null) return null;
  const bag = raw as Record<string, unknown>;
  const opensOn = text(bag.opensOn);
  const closesOn = text(bag.closesOn);
  if (!opensOn || !closesOn) return null;
  return {
    status: bag.status === "open" ? "open" : "closed",
    opensOn,
    closesOn,
    targetLocation: text(bag.targetLocation) ?? "",
    summary: text(bag.summary),
    rules: readRules(bag.eligibility),
    postedAt: text(bag.postedAt),
  };
}

function applicantFacts(row: ApplicantRow): ApplicantFacts {
  return { employeeId: row.id, status: row.status, joiningDate: row.joining_date, lastRating: numeric(row.last_rating) };
}

export type InternalJob = {
  requisitionId: string;
  code: string | null;
  title: string | null;
  designation: string | null;
  department: string | null;
  positions: number | null;
  hiringManager: string | null;
  posting: InternalPosting;
  applicantCount: number | null;
  myEligibility: EligibilityVerdict | null;
  myApplicationId: string | null;
};

export type InternalApplication = {
  id: string;
  version: number;
  requisitionId: string;
  requisitionCode: string | null;
  role: string | null;
  department: string | null;
  targetLocation: string | null;
  applicant: { id: string; code: string | null; name: string | null; designation: string | null; department: string | null };
  manager: { id: string | null; name: string | null };
  stage: IjpStage;
  appliedOn: string;
  statement: string;
  eligibility: EligibilityCheck[];
  acknowledgement: { at: string; comment: string | null } | null;
  clearance: ManagerClearance;
  history: Array<{ stage: IjpStage; at: string; note: string | null }>;
  mobilityRequestId: string | null;
  mobilityStatus: string | null;
  updatedAt: string | null;
  isMine: boolean;
  isMyReport: boolean;
  actions: IjpActionGate[];
};

export type InternalJobBoard = {
  asOf: string;
  capabilities: IjpCapabilities;
  jobs: InternalJob[];
  postable: Array<{ requisitionId: string; code: string | null; title: string | null; department: string | null; suggestedLocation: string | null }>;
  applications: InternalApplication[];
  viewerEmployeeId: string | null;
};

function readHistory(value: unknown): Array<{ stage: IjpStage; at: string; note: string | null }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const bag = entry as Record<string, unknown>;
    const at = text(bag.at);
    return isStage(bag.stage) && at ? [{ stage: bag.stage, at, note: text(bag.note) }] : [];
  });
}

function readChecks(value: unknown): EligibilityCheck[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is EligibilityCheck => typeof entry === "object" && entry !== null && typeof (entry as { rule?: unknown }).rule === "string");
}

function stateOf(row: ApplicationRow): ApplicationState {
  const data = row.data ?? {};
  const appliedOn = text(data.appliedOn) ?? iso(row.created_at)?.slice(0, 10) ?? today();
  const ack = typeof data.acknowledgement === "object" && data.acknowledgement !== null ? (data.acknowledgement as Record<string, unknown>) : null;
  return {
    stage: isStage(row.status) ? row.status : "applied",
    applicantEmployeeId: row.employee_id,
    managerEmployeeId: text(data.managerEmployeeId),
    appliedOn,
    acknowledgedAt: ack ? text(ack.at) : null,
    managerNoticeDays: numeric(data.managerNoticeDays as number | null | undefined),
  };
}

/** Pure projection of one stored application for this viewer. */
export function projectApplication(row: ApplicationRow, viewer: IjpViewer, asOf: string): InternalApplication {
  const data = row.data ?? {};
  const state = stateOf(row);
  const requisition = row.requisition_attributes ?? {};
  const ack = typeof data.acknowledgement === "object" && data.acknowledgement !== null ? (data.acknowledgement as Record<string, unknown>) : null;
  return {
    id: row.id,
    version: numeric(data.version as number | undefined) ?? 1,
    requisitionId: row.reference_id,
    requisitionCode: text(requisition.code),
    role: text(requisition.designation) ?? text(requisition.title),
    department: text(row.department_name),
    targetLocation: text(data.targetLocation),
    applicant: { id: row.employee_id, code: row.employee_code, name: fullName(row.first_name, row.last_name), designation: row.designation, department: row.current_department },
    manager: { id: state.managerEmployeeId, name: row.manager_name },
    stage: state.stage,
    appliedOn: state.appliedOn,
    statement: text(data.statement) ?? "",
    eligibility: readChecks(data.eligibility),
    acknowledgement: ack && text(ack.at) ? { at: text(ack.at) as string, comment: text(ack.comment) } : null,
    clearance: managerClearance(state, asOf),
    history: readHistory(data.history),
    mobilityRequestId: text(data.mobilityRequestId),
    mobilityStatus: row.mobility_status,
    updatedAt: iso(row.updated_at),
    isMine: viewer.employeeId !== null && viewer.employeeId === row.employee_id,
    isMyReport: viewer.employeeId !== null && viewer.employeeId === state.managerEmployeeId,
    actions: applicationActionGates(state, viewer, asOf),
  };
}

function applicationScope(caps: IjpCapabilities): ApplicationScope {
  if (caps.recruit || caps.acknowledgeAll) return "all";
  if (caps.acknowledgeTeam) return "team";
  if (caps.apply || caps.read) return "self";
  return "none";
}

function requireRead(caps: IjpCapabilities): void {
  if (!caps.read && !caps.apply && !caps.recruit && !caps.manage) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This action is not permitted for the current role." });
  }
}

function jobOf(row: PostingRow, posting: InternalPosting, caps: IjpCapabilities, applicant: ApplicantRow | null, mine: Map<string, string>, asOf: string): InternalJob {
  const attributes = row.attributes ?? {};
  const positions = numeric(attributes.positions as number | string | null | undefined);
  return {
    requisitionId: row.id,
    code: text(attributes.code),
    title: text(attributes.title),
    designation: text(attributes.designation),
    department: text(row.department_name),
    positions,
    hiringManager: row.hiring_manager_name,
    posting,
    applicantCount: caps.recruit || caps.manage ? Number(row.applicant_count) : null,
    myEligibility: applicant
      ? evaluateEligibility({ opensOn: posting.opensOn, closesOn: posting.closesOn, hiringManagerEmployeeId: row.hiring_manager_employee_id, rules: posting.rules }, applicantFacts(applicant), asOf)
      : null,
    myApplicationId: mine.get(row.id) ?? null,
  };
}

export async function loadInternalJobBoard(access: Access): Promise<InternalJobBoard> {
  const viewer = viewerOf(access);
  const caps = ijpCapabilities(viewer);
  requireRead(caps);
  const asOf = today();
  const scope = applicationScope(caps);
  const [postingRows, postableRows, applicant, applicationRows] = await Promise.all([
    selectPostings(access),
    caps.manage ? selectPostable(access) : Promise.resolve([]),
    caps.apply && viewer.employeeId ? selectApplicant(access, viewer.employeeId) : Promise.resolve(null),
    selectApplications(access, scope, viewer.employeeId),
  ]);
  const applications = applicationRows.map((row) => projectApplication(row, viewer, asOf));
  const mine = new Map(applications.filter((application) => application.isMine && application.stage !== "withdrawn").map((application) => [application.requisitionId, application.id]));
  const jobs = postingRows.flatMap((row) => {
    const posting = readPosting(row.attributes ?? {});
    if (!posting) return [];
    // Employees see open postings only; recruiters also see the closed ones they manage.
    if (posting.status !== "open" && !(caps.manage || caps.recruit)) return [];
    return [jobOf(row, posting, caps, applicant, mine, asOf)];
  });
  return {
    asOf,
    capabilities: caps,
    jobs,
    postable: postableRows.map((row) => ({
      requisitionId: row.id,
      code: text(row.attributes?.code),
      title: text(row.attributes?.title),
      department: text(row.department_name),
      suggestedLocation: row.hiring_manager_location,
    })),
    applications,
    viewerEmployeeId: viewer.employeeId,
  };
}

/** Opens (or re-opens with new terms) or closes an internal posting on an approved requisition. */
export async function commandPosting(access: Access, input: PostingCommand, requestId: string): Promise<{ id: string; status: "open" | "closed" }> {
  enforce(access.context, `${IJP_PERMISSION}.write`, { tenantId: access.tenantId });
  const requisition = await selectRequisitionForPosting(access, input.requisitionId);
  if (!requisition) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  const version = await selectRequisitionVersion(access, input.requisitionId);
  if (version === null) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  const current = readPosting(requisition.attributes ?? {});

  if (input.action === "close") {
    if (!current || current.status !== "open") {
      throw new HttpError({ status: 409, code: "IJP_POSTING_NOT_OPEN", message: "This requisition is not open to internal applicants.", details: [{ field: "requisitionId", issue: "not_open" }] });
    }
    const posting = { ...(requisition.attributes.internal_posting as Record<string, unknown>), status: "closed", closedAt: new Date().toISOString(), closedReason: input.reason, closedByMembershipId: access.context.membershipId };
    const written = await writePosting(access, {
      requisitionId: requisition.id,
      expectedVersion: version,
      posting,
      audit: { action: "talent.internal_job.close", entityType: "requisition", entityId: requisition.id, reason: input.reason, after: { status: "closed" }, requestId },
      outbox: { eventType: "talent.internal_job.closed", aggregateId: requisition.id, payload: { requisitionId: requisition.id } },
    });
    if (!written) throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "The requisition changed while you were editing. Refresh and retry." });
    return { id: requisition.id, status: "closed" };
  }

  if (String(requisition.attributes?.status ?? "draft") !== "approved") {
    throw new HttpError({
      status: 422,
      code: "IJP_REQUISITION_NOT_APPROVED",
      message: "Only an approved requisition can be posted internally.",
      details: [{ field: "requisitionId", issue: "not_approved" }],
    });
  }
  const posting = {
    status: "open",
    opensOn: input.opensOn,
    closesOn: input.closesOn,
    targetLocation: input.targetLocation,
    summary: input.summary ?? null,
    eligibility: input.eligibility,
    postedAt: new Date().toISOString(),
    postedByMembershipId: access.context.membershipId,
  };
  const written = await writePosting(access, {
    requisitionId: requisition.id,
    expectedVersion: version,
    posting,
    audit: { action: "talent.internal_job.open", entityType: "requisition", entityId: requisition.id, reason: "Requisition opened to internal applicants", after: posting, requestId },
    outbox: { eventType: "talent.internal_job.posted", aggregateId: requisition.id, payload: { requisitionId: requisition.id, closesOn: input.closesOn } },
  });
  if (!written) throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "The requisition changed while you were editing. Refresh and retry." });
  return { id: requisition.id, status: "open" };
}

function failedChecks(checks: EligibilityCheck[]) {
  return checks.filter((check) => !check.passed).map((check) => ({ field: check.rule, issue: `ineligible_${check.rule}` }));
}

export async function applyForInternalJob(access: Access, input: ApplyInput, requestId: string): Promise<{ id: string; stage: IjpStage }> {
  const viewer = viewerOf(access);
  const caps = ijpCapabilities(viewer);
  if (!viewer.employeeId) {
    throw new HttpError({ status: 403, code: "EMPLOYEE_LINK_REQUIRED", message: "Link this account to its employee profile before using self-service or team workflows." });
  }
  if (!caps.apply) throw new HttpError({ status: 403, code: "FORBIDDEN", message: "This action is not permitted for the current role." });

  const [requisition, applicant] = await Promise.all([selectRequisitionForPosting(access, input.requisitionId), selectApplicant(access, viewer.employeeId)]);
  const posting = requisition ? readPosting(requisition.attributes ?? {}) : null;
  if (!requisition || !posting || posting.status !== "open") {
    throw new HttpError({ status: 404, code: "IJP_POSTING_NOT_OPEN", message: "This internal job is not open for applications.", details: [{ field: "requisitionId", issue: "not_open" }] });
  }
  if (!applicant) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });

  const asOf = today();
  const verdict = evaluateEligibility({ opensOn: posting.opensOn, closesOn: posting.closesOn, hiringManagerEmployeeId: requisition.hiring_manager_employee_id, rules: posting.rules }, applicantFacts(applicant), asOf);
  if (!verdict.eligible) {
    throw new HttpError({ status: 422, code: "IJP_NOT_ELIGIBLE", message: "You do not meet the eligibility rules of this internal job.", details: failedChecks(verdict.checks) });
  }

  const id = randomUUID();
  const data = {
    version: 1,
    appliedOn: asOf,
    statement: input.statement,
    managerEmployeeId: applicant.manager_employee_id,
    managerNoticeDays: posting.rules.managerNoticeDays,
    targetLocation: posting.targetLocation,
    eligibility: verdict.checks,
    acknowledgement: null,
    history: [{ stage: "applied", at: new Date().toISOString(), note: null, byMembershipId: access.context.membershipId }],
  };
  const inserted = await insertApplication(access, {
    id,
    employeeId: applicant.id,
    requisitionId: requisition.id,
    externalKey: ijpExternalKey(requisition.id, applicant.id),
    appliedOn: asOf,
    data,
    audit: { action: "talent.internal_application.submit", entityType: "internal_job_application", entityId: id, reason: "Internal application submitted", after: { requisitionId: requisition.id, stage: "applied" }, requestId },
    outbox: {
      eventType: "talent.internal_application.submitted",
      aggregateId: id,
      // The current manager is notified from this event; the payload carries ids only.
      payload: { applicationId: id, requisitionId: requisition.id, employeeId: applicant.id, managerEmployeeId: applicant.manager_employee_id },
    },
  });
  if (!inserted) {
    throw new HttpError({ status: 409, code: "IJP_ALREADY_APPLIED", message: "You have already applied for this internal job.", details: [{ field: "requisitionId", issue: "already_applied" }] });
  }
  return { id, stage: "applied" };
}

async function handoffToMobility(access: Access, application: InternalApplication, input: Extract<ApplicationActionInput, { action: "handoff" }>, key: string): Promise<{ id: string; status: string }> {
  const created = (await mutateOperationalRecord(access, "mobility", {
    action: "create",
    key: `${key}:create`,
    input: {
      employeeId: application.applicant.id,
      targetRole: application.role ?? "",
      targetDepartment: application.department ?? "",
      targetLocation: application.targetLocation ?? "",
      effectiveDate: input.effectiveDate,
      motivation: application.statement,
      developmentPlan: input.developmentPlan,
    },
  })) as { id?: unknown; version?: unknown };
  const id = typeof created.id === "string" ? created.id : null;
  if (!id) throw new HttpError({ status: 409, code: "WORKFLOW_CONFLICT", message: "The transfer request could not be created. Refresh and retry." });
  const submitted = (await mutateOperationalRecord(access, "mobility", {
    id,
    action: "submit",
    version: Number(created.version ?? 1),
    key: `${key}:submit`,
    input: { reason: `Internal job ${application.requisitionCode ?? application.requisitionId}` },
  })) as { status?: unknown };
  return { id, status: typeof submitted.status === "string" ? submitted.status : "submitted" };
}

export async function actOnApplication(access: Access, applicationId: string, input: ApplicationActionInput, idempotencyKey: string, requestId: string): Promise<{ id: string; stage: IjpStage; mobilityRequestId: string | null }> {
  const viewer = viewerOf(access);
  const caps = ijpCapabilities(viewer);
  requireRead(caps);
  const [row] = await selectApplications(access, applicationScope(caps), viewer.employeeId, applicationId);
  if (!row) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The requested record was not found." });
  const asOf = today();
  const application = projectApplication(row, viewer, asOf);
  const gate = application.actions.find((entry) => entry.action === input.action);
  if (!gate || !gate.allowed) {
    const reason = gate?.reason ?? "terminal";
    throw new HttpError({ status: gateStatus(reason), code: `IJP_${reason.toUpperCase()}`, message: "This action is not available for this application.", details: [{ field: "action", issue: reason }] });
  }
  if (input.version !== application.version) {
    throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "The application changed while you were reviewing it. Refresh and retry." });
  }

  const data: Record<string, unknown> = { ...(row.data ?? {}) };
  const nextStage = stageAfter(input.action, application.stage);
  const now = new Date().toISOString();
  let note: string | null = null;
  let mobilityRequestId: string | null = application.mobilityRequestId;

  switch (input.action) {
    case "acknowledge":
      data.acknowledgement = { at: now, comment: input.comment ?? null, byMembershipId: access.context.membershipId, byEmployeeId: viewer.employeeId };
      note = input.comment ?? null;
      break;
    case "advance":
      note = input.note ?? null;
      break;
    case "decline":
      note = input.reason;
      break;
    case "withdraw":
      note = input.reason ?? null;
      break;
    case "handoff": {
      const mobility = await handoffToMobility(access, application, input, idempotencyKey);
      mobilityRequestId = mobility.id;
      data.mobilityRequestId = mobility.id;
      data.effectiveDate = input.effectiveDate;
      note = input.developmentPlan;
      break;
    }
    default: {
      const exhaustive: never = input;
      throw new HttpError({ status: 400, code: "BAD_REQUEST", message: `Unknown action ${String(exhaustive)}.` });
    }
  }
  const history = Array.isArray(data.history) ? [...(data.history as unknown[])] : [];
  if (nextStage !== application.stage) history.push({ stage: nextStage, at: now, note, byMembershipId: access.context.membershipId });
  data.history = history;

  const written = await updateApplication(access, {
    id: application.id,
    expectedVersion: application.version,
    status: nextStage,
    data,
    audit: {
      action: `talent.internal_application.${input.action}`,
      entityType: "internal_job_application",
      entityId: application.id,
      reason: note ?? input.action,
      after: { from: application.stage, to: nextStage, mobilityRequestId },
      requestId,
    },
    outbox: {
      eventType: `talent.internal_application.${input.action}`,
      aggregateId: application.id,
      payload: { applicationId: application.id, employeeId: application.applicant.id, managerEmployeeId: application.manager.id, from: application.stage, to: nextStage, mobilityRequestId },
    },
  });
  if (!written) throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "The application changed while you were reviewing it. Refresh and retry." });
  return { id: application.id, stage: nextStage, mobilityRequestId };
}
