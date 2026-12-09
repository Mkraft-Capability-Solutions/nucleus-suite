import { nextStatus, stageFor, type DeskAction, type DeskKind, type DeskStage } from "@/lib/travel-expense/workflow";
import { compareMinor, subtractMinor } from "@/lib/travel-expense/money";

/**
 * Pure decision rules of the travel & expense desk: who may take which action at which stage, how a
 * trip settles against its advance, and how an export cell is neutralised. No I/O, so every rule is
 * unit-tested directly and reads the same wherever it is applied.
 */

export const DESK_PERMISSION = "workforce.travel";

export type DeskCapabilities = {
  readAll: boolean; readTeam: boolean; readSelf: boolean;
  writeAll: boolean; writeSelf: boolean;
  approveAll: boolean; approveTeam: boolean;
};

export function deskCapabilities(has: (permission: string) => boolean): DeskCapabilities {
  const p = DESK_PERMISSION;
  return {
    readAll: has(`${p}.read`), readTeam: has(`${p}.team.read`), readSelf: has(`${p}.self.read`),
    writeAll: has(`${p}.write`), writeSelf: has(`${p}.self.write`),
    approveAll: has(`${p}.approve`), approveTeam: has(`${p}.team.approve`),
  };
}

export type DeskActor = { membershipId: string; employeeId: string | null };

/** The facts about a record an authorization decision needs. */
export type DeskRecordFacts = {
  status: string;
  employeeId: string | null;
  createdByMembershipId: string;
  /** The requester's reporting manager (employee id), or null when they have none. */
  employeeManagerId: string | null;
  /** Membership that took the manager-stage decision, once taken. */
  managerApproverMembershipId: string | null;
};

export type DeskDenial = "ILLEGAL_TRANSITION" | "FORBIDDEN" | "SEPARATION_OF_DUTIES" | "DISTINCT_APPROVER_REQUIRED";
export type ActionDecision =
  | { allowed: true; stage: DeskStage; to: string; actingAs: "requester" | "on_behalf" | "manager" | "override" | "finance" }
  | { allowed: false; reason: DeskDenial };

function isOwn(record: DeskRecordFacts, actor: DeskActor): boolean {
  return record.createdByMembershipId === actor.membershipId || (actor.employeeId !== null && record.employeeId === actor.employeeId);
}

/**
 * Server-side approver check. A requester never decides their own request (INV-SEC-02); the manager
 * stage belongs to the reporting manager (a tenant-wide approver may stand in, recorded as an override);
 * the finance stage needs the tenant-wide approver and a different person from the manager stage.
 */
export function decideAction(kind: DeskKind, action: DeskAction, record: DeskRecordFacts, actor: DeskActor, caps: DeskCapabilities): ActionDecision {
  const to = nextStatus(kind, action, record.status);
  if (to === null) return { allowed: false, reason: "ILLEGAL_TRANSITION" };
  const stage = stageFor(kind, action, record.status);
  if (stage === "requester") {
    if (actor.employeeId !== null && record.employeeId === actor.employeeId && (caps.writeSelf || caps.writeAll)) return { allowed: true, stage, to, actingAs: "requester" };
    if (caps.writeAll && record.createdByMembershipId === actor.membershipId) return { allowed: true, stage, to, actingAs: "on_behalf" };
    return { allowed: false, reason: "FORBIDDEN" };
  }
  if (isOwn(record, actor)) return { allowed: false, reason: "SEPARATION_OF_DUTIES" };
  if (stage === "manager") {
    const isManager = actor.employeeId !== null && record.employeeManagerId === actor.employeeId;
    if (isManager && (caps.approveTeam || caps.approveAll)) return { allowed: true, stage, to, actingAs: "manager" };
    if (caps.approveAll) return { allowed: true, stage, to, actingAs: "override" };
    return { allowed: false, reason: "FORBIDDEN" };
  }
  if (!caps.approveAll) return { allowed: false, reason: "FORBIDDEN" };
  if (record.managerApproverMembershipId !== null && record.managerApproverMembershipId === actor.membershipId) return { allowed: false, reason: "DISTINCT_APPROVER_REQUIRED" };
  return { allowed: true, stage, to, actingAs: "finance" };
}

export type Settlement = {
  advancePaidMinor: number;
  /** Passed amount of the trip's claims (approved, scheduled or reimbursed). */
  claimedMinor: number;
  /** claimed − advance: positive = still owed to the employee, negative = the employee owes it back. */
  netMinor: number;
  outcome: "payable" | "recoverable" | "nil";
  /** Advance recovered through payroll so the trip nets to its actual cost (claims are paid in full). */
  recoveryMinor: number;
};

export function settlementOf(advancePaidMinor: number, claimedMinor: number): Settlement {
  const netMinor = subtractMinor(claimedMinor, advancePaidMinor);
  const sign = compareMinor(netMinor, 0);
  return { advancePaidMinor, claimedMinor, netMinor, outcome: sign > 0 ? "payable" : sign < 0 ? "recoverable" : "nil", recoveryMinor: advancePaidMinor };
}

/** Payroll run states after which a period no longer accepts inputs (a reversal run is needed instead). */
export const CLOSED_RUN_STATUSES: readonly string[] = ["approved", "finalized"];

export function periodIsOpen(runStatuses: readonly string[]): boolean {
  return !runStatuses.some((status) => CLOSED_RUN_STATUSES.includes(status));
}

/** A CSV cell with formula injection neutralised (a leading = + - @ tab or CR is prefixed) and quoting applied. */
export function csvCell(value: string | number | null | undefined): string {
  const raw = value === null || value === undefined ? "" : String(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function csvRow(values: ReadonlyArray<string | number | null | undefined>): string {
  return values.map(csvCell).join(",");
}

/** Magic-number check: the bytes really are the declared type (a renamed file is refused). */
export function sniffMatchesMime(bytes: Uint8Array, mime: string): boolean {
  const starts = (...signature: number[]) => signature.every((byte, index) => bytes[index] === byte);
  switch (mime) {
    case "application/pdf": return starts(0x25, 0x50, 0x44, 0x46);
    case "image/png": return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/jpeg": return starts(0xff, 0xd8, 0xff);
    case "image/webp": return starts(0x52, 0x49, 0x46, 0x46) && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50;
    default: return false;
  }
}
