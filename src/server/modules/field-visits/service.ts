import "server-only";

import { createHash, randomUUID } from "node:crypto";
import type { z } from "zod";
import {
  FIELD_PERMISSION, localDate, minutesBetween, REVIEW_ACTIONS, summarizeDay, VISIT_TRANSITIONS,
  type FieldVisit, type VisitAction, type VisitStatus,
} from "@/lib/field-visits/visits";
import type { FieldViewer, MyDay, TeamDay, TeamMember } from "@/lib/field-visits/api-types";
import { checkOutSchema, reasonActionSchema, verifySchema, type CheckIn, type VisitListQuery } from "@/lib/validations/field-visits";
import type { Access } from "@/server/platform/access";
import { HttpError } from "@/server/platform/http";
import { operationalScope } from "@/server/workflows/operational-access";
import {
  insertVisit, readDayVisits, readEmployeeNames, readTenantTimeZone, readVisit, updateVisit,
  type Scope, type WriteResult,
} from "./repository";

/**
 * Field staff visits (menu: Time → Time tracking → Field staff, item `ops_field`).
 *
 * RBAC on `workforce.field` with the operational scopes: `.self.read` / `.self.write` to log one's own visits,
 * `.team.read` / `.team.approve` for direct reports, the unscoped keys organisation-wide (the time office). Check-in,
 * check-out and cancel act on one's own visits; verify and flag are reviews and never apply to one's own visit.
 * The visit day is the organisation's local date (tenants.timezone); instants are stored in UTC.
 */

function viewerOf(access: Access, scope: Scope): FieldViewer {
  const has = (key: string) => access.context.permissions.includes(key);
  const p = FIELD_PERMISSION;
  return {
    employeeId: access.context.employeeId ?? null,
    scope,
    canWrite: has(`${p}.write`) || has(`${p}.self.write`),
    canReview: has(`${p}.approve`) || has(`${p}.team.approve`),
    canViewTeam: has(`${p}.read`) || has(`${p}.team.read`),
  };
}

export async function listFieldVisits(access: Access, query: VisitListQuery, now: Date = new Date()): Promise<MyDay | TeamDay> {
  const scope = operationalScope(access, FIELD_PERMISSION, "read");
  const viewer = viewerOf(access, scope);
  const today = localDate(now, await readTenantTimeZone(access));
  const date = query.date ?? today;
  if (query.view === "team") {
    if (scope === "self") throw new HttpError({ status: 403, code: "FORBIDDEN", message: "Your role can see only your own field visits." });
    const visits = await readDayVisits(access, { scope, date, view: "team" });
    return { view: "team", viewer, date, today, scope, members: groupTeam(visits, await readEmployeeNames(access, visits.map((visit) => visit.employeeId)), now) };
  }
  if (!viewer.employeeId) return { view: "mine", viewer, date, today, visits: [], summary: summarizeDay([], now) };
  const visits = await readDayVisits(access, { scope, date, view: "mine" });
  return { view: "mine", viewer, date, today, visits, summary: summarizeDay(visits, now) };
}

/** Pure (unit-tested): one row per employee with the day summary, by name. */
export function groupTeam(visits: readonly FieldVisit[], names: ReadonlyArray<{ id: string; name: string; employeeCode: string | null }>, now: Date): TeamMember[] {
  const byEmployee = new Map<string, FieldVisit[]>();
  for (const visit of visits) byEmployee.set(visit.employeeId, [...(byEmployee.get(visit.employeeId) ?? []), visit]);
  const nameOf = new Map(names.map((name) => [name.id, name]));
  return [...byEmployee.entries()]
    .map(([employeeId, own]) => ({ employeeId, name: nameOf.get(employeeId)?.name ?? employeeId, employeeCode: nameOf.get(employeeId)?.employeeCode ?? null, summary: summarizeDay(own, now), visits: own }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const fingerprintOf = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

function settle(result: WriteResult, onEmpty: () => never): Record<string, unknown> {
  if (result?.conflict) throw new HttpError({ status: 409, code: "IDEMPOTENCY_KEY_REUSED", message: "This request key was used for a different request." });
  if (!result) return onEmpty();
  return result.response;
}

export async function checkInVisit(access: Access, input: CheckIn, key: string, requestId: string, now: Date = new Date()) {
  operationalScope(access, FIELD_PERMISSION, "write");
  const employeeId = access.context.employeeId ?? null;
  if (!employeeId) throw new HttpError({ status: 422, code: "EMPLOYEE_LINK_REQUIRED", message: "Your account is not linked to an employee record, so there are no visits to log." });
  const data = {
    visitDate: localDate(now, await readTenantTimeZone(access)),
    clientName: input.clientName,
    siteName: input.siteName,
    ...(input.siteAddress ? { siteAddress: input.siteAddress } : {}),
    purpose: input.purpose,
    ...(input.notes ? { notes: input.notes } : {}),
    checkInAt: now.toISOString(),
    checkInLat: input.geo.lat,
    checkInLng: input.geo.lng,
    ...(input.geo.accuracyM !== undefined ? { checkInAccuracyM: Math.round(input.geo.accuracyM) } : {}),
  };
  // The fingerprint is the employee's request, not the server clock, so a retry with the same key replays.
  const fingerprint = fingerprintOf({ action: "check_in", employeeId, input });
  const result = await insertVisit(access, { id: randomUUID(), employeeId, data, key, fingerprint, reason: input.purpose, requestId });
  return settle(result, () => {
    throw new HttpError({ status: 409, code: "OPEN_VISIT_EXISTS", message: "You already have an open visit. Check out of it before you check in at the next site." });
  });
}

export type TransitionPlan = { to: VisitStatus; patch: Record<string, unknown>; reason: string; review: boolean };

/**
 * Pure (unit-tested): what an action does to a visit. Throws 409 when the visit is in the wrong state or changed
 * since it was read, and when a reviewer would review their own visit; 400 when the body does not fit the action.
 */
export function planTransition(visit: FieldVisit, action: VisitAction, body: unknown, actor: { employeeId: string | null; membershipId: string }, now: Date): TransitionPlan & { version: number } {
  const transition = VISIT_TRANSITIONS[action];
  const review = REVIEW_ACTIONS.includes(action);
  if (review && (visit.employeeId === actor.employeeId || visit.createdByViewer)) {
    throw new HttpError({ status: 409, code: "SEPARATION_OF_DUTIES", message: "This visit is yours, so you cannot review it. A different reviewer is required." });
  }
  if (!review && visit.employeeId !== actor.employeeId) {
    throw new HttpError({ status: 403, code: "FORBIDDEN", message: "Only the employee who made the visit can check out of it or cancel it." });
  }
  const parse = <T,>(schema: z.ZodType<T>): T => {
    const parsed = schema.safeParse(body);
    if (!parsed.success) throw new HttpError({ status: 400, code: "VALIDATION_FAILED", message: parsed.error.issues[0]?.message ?? "Check the highlighted fields.", details: parsed.error.issues.map((issue) => ({ field: issue.path.map(String).join("."), issue: issue.message })) });
    return parsed.data;
  };
  const at = now.toISOString();
  let plan: TransitionPlan & { version: number };
  switch (action) {
    case "check-out": {
      const input = parse(checkOutSchema);
      plan = {
        version: input.version, to: transition.to, review, reason: input.outcome,
        patch: {
          checkOutAt: at, checkOutLat: input.geo.lat, checkOutLng: input.geo.lng,
          ...(input.geo.accuracyM !== undefined ? { checkOutAccuracyM: Math.round(input.geo.accuracyM) } : {}),
          outcome: input.outcome, ...(input.notes ? { notes: input.notes } : {}),
          durationMinutes: minutesBetween(visit.checkInAt, at) ?? 0,
        },
      };
      break;
    }
    case "cancel": {
      const input = parse(reasonActionSchema);
      plan = { version: input.version, to: transition.to, review, reason: input.reason, patch: { cancelReason: input.reason, cancelledAt: at } };
      break;
    }
    case "flag": {
      const input = parse(reasonActionSchema);
      plan = { version: input.version, to: transition.to, review, reason: input.reason, patch: { reviewReason: input.reason, reviewedAt: at, reviewedByMembershipId: actor.membershipId } };
      break;
    }
    case "verify": {
      const input = parse(verifySchema);
      plan = { version: input.version, to: transition.to, review, reason: input.reason ?? "verified", patch: { reviewReason: input.reason ?? null, reviewedAt: at, reviewedByMembershipId: actor.membershipId } };
      break;
    }
    default: {
      const unreachable: never = action;
      throw new HttpError({ status: 404, code: "NOT_FOUND", message: `Unknown action ${String(unreachable)}.` });
    }
  }
  if (plan.version !== visit.version) throw new HttpError({ status: 409, code: "VERSION_CONFLICT", message: "This visit changed since you opened it. Refresh and try again." });
  if (!transition.from.includes(visit.status)) throw new HttpError({ status: 409, code: "VISIT_STATE", message: "This action is not available for the visit in its current state." });
  return plan;
}

export async function transitionVisit(access: Access, id: string, action: VisitAction, body: unknown, key: string, requestId: string, now: Date = new Date()) {
  const review = REVIEW_ACTIONS.includes(action);
  const scope = operationalScope(access, FIELD_PERMISSION, review ? "approve" : "write");
  const visit = await readVisit(access, id, scope);
  if (!visit) throw new HttpError({ status: 404, code: "NOT_FOUND", message: "The visit was not found." });
  const actor = { employeeId: access.context.employeeId ?? null, membershipId: access.context.membershipId };
  let plan: TransitionPlan & { version: number };
  try {
    plan = planTransition(visit, action, body, actor, now);
  } catch (error) {
    // A retried request finds the visit already moved: let the stored response answer it instead of a state error.
    if (!(error instanceof HttpError) || !["VERSION_CONFLICT", "VISIT_STATE"].includes(error.code)) throw error;
    const replay = await updateVisit(access, { id, version: -1, from: [], to: visit.status, patch: {}, action: action.replace("-", "_"), reason: action, scope, review, key, fingerprint: fingerprintOf({ id, action, body }), requestId });
    if (replay && !replay.conflict) return replay.response;
    throw error;
  }
  const result = await updateVisit(access, {
    id, version: plan.version, from: VISIT_TRANSITIONS[action].from, to: plan.to, patch: plan.patch, action: action.replace("-", "_"), reason: plan.reason,
    scope, review, key, fingerprint: fingerprintOf({ id, action, body }), requestId,
  });
  return settle(result, () => {
    throw new HttpError({ status: 409, code: "WORKFLOW_CONFLICT", message: "The visit changed or the action is not allowed in its current state. Refresh and try again." });
  });
}
