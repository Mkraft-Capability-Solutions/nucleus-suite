import type { Translate } from "../workspaceHttp";
import { NS } from "./useRecruitmentData";

/** Draft of the create-requisition wizard; mirrors raiseRequisitionSchema (src/server/talent/requisition-raise.ts). */
export type RequisitionForm = {
  title: string; departmentId: string; designation: string; positions: string; budget: string;
  hiringManagerEmployeeId: string; requisitionType: "addition" | "replacement";
  againstPositionCode: string; replacingEmployeeId: string; overrideRequested: boolean; overrideReason: string;
};

export type RequisitionStep = "role" | "headcount" | "approval" | "review";
export const REQUISITION_STEPS: readonly RequisitionStep[] = ["role", "headcount", "approval", "review"];

/** Which step owns each field (server field names included, so server errors land on the right step). */
export const FIELD_STEP: Readonly<Record<string, Exclude<RequisitionStep, "review">>> = {
  title: "role", departmentId: "role", designation: "role", requisitionType: "role", againstPositionCode: "role", replacingEmployeeId: "role",
  positions: "headcount", ctcMaxMinor: "headcount",
  hiringManagerEmployeeId: "approval", overrideReason: "approval",
};

/** Field order for focusing the first invalid control; ids are `req-<field>`. */
export const FIELD_ORDER = ["title", "departmentId", "designation", "againstPositionCode", "replacingEmployeeId", "positions", "ctcMaxMinor", "hiringManagerEmployeeId", "overrideReason"] as const;

export const MAX_POSITIONS = 99;
export const MIN_TITLE = 3;

export function validateRequisition(form: RequisitionForm, minReason: number, t: Translate): Record<string, string> {
  const errors: Record<string, string> = {};
  if (form.title.trim().length < MIN_TITLE) errors.title = t(`${NS}.err_title`, "Enter a job title of at least 3 characters.");
  if (!form.departmentId) errors.departmentId = t(`${NS}.err_department`, "Choose a department.");
  if (form.requisitionType === "addition" && form.designation.trim().length < 1) errors.designation = t(`${NS}.err_designation`, "An addition needs a designation so its sanctioned strength can be found.");
  const positions = Number(form.positions);
  if (!Number.isInteger(positions) || positions < 1 || positions > MAX_POSITIONS) errors.positions = t(`${NS}.err_positions`, "Enter a whole number from 1 to 99.");
  const budget = Number(form.budget);
  if (!form.budget.trim() || !Number.isFinite(budget) || budget <= 0) errors.ctcMaxMinor = t(`${NS}.err_budget`, "Enter a positive annual CTC budget.");
  if (!form.hiringManagerEmployeeId) errors.hiringManagerEmployeeId = t(`${NS}.err_manager`, "Choose the hiring manager.");
  if (form.requisitionType === "replacement") {
    if (!form.againstPositionCode.trim()) errors.againstPositionCode = t(`${NS}.err_vacated`, "A replacement must name the vacated position code.");
    if (!form.replacingEmployeeId) errors.replacingEmployeeId = t(`${NS}.err_incumbent`, "Choose the previous incumbent.");
  }
  if (form.overrideRequested && form.overrideReason.trim().length < minReason) {
    errors.overrideReason = t(`${NS}.err_override`, "An override needs a justification of at least {min} characters.", { min: minReason });
  }
  return errors;
}

/** Errors that belong to one step. */
export function stepErrors(errors: Record<string, string>, step: RequisitionStep): string[] {
  return Object.keys(errors).filter((field) => FIELD_STEP[field] === step);
}

/** The step to open for a set of errors (first step with one), or null. */
export function firstStepWithError(errors: Record<string, string>): RequisitionStep | null {
  return REQUISITION_STEPS.find((step) => stepErrors(errors, step).length > 0) ?? null;
}
