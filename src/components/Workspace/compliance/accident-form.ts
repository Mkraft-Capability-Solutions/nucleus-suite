import { NS, type Translate } from "./api";

/** Form 18 accident notice draft and its client checks (mirrors accidentSchema in src/server/compliance/factory-registers.ts). */

export const ACCIDENT_EMPTY = {
  injuredPersonName: "", tokenNo: "", age: "", sex: "", occupation: "", exactPlace: "", dateOfOccurrence: "", timeOfOccurrence: "",
  natureOfInjury: "", causeOfAccident: "", lostWorkdays: "", investigatingOfficer: "", remedialActions: "", inspectorateNotifiedOn: "",
};
export type AccidentForm = typeof ACCIDENT_EMPTY;
export type AccidentField = keyof AccidentForm;

export const ACCIDENT_REQUIRED: ReadonlyArray<AccidentField> = ["injuredPersonName", "tokenNo", "occupation", "exactPlace", "dateOfOccurrence", "natureOfInjury", "lostWorkdays", "remedialActions"];
/** Screen order, so the first invalid field gets focus on submit. */
export const ACCIDENT_ORDER: ReadonlyArray<AccidentField> = [
  "injuredPersonName", "tokenNo", "occupation", "age", "sex", "dateOfOccurrence", "timeOfOccurrence", "exactPlace", "natureOfInjury",
  "causeOfAccident", "lostWorkdays", "inspectorateNotifiedOn", "investigatingOfficer", "remedialActions",
];
export const ACCIDENT_LIMITS = { ageMin: 14, ageMax: 100, lostMin: 0, lostMax: 365, lostStep: 0.5, textMax: 1000 } as const;

export function validateAccident(form: AccidentForm, today: string, t: Translate): Partial<Record<AccidentField, string>> {
  const errors: Partial<Record<AccidentField, string>> = {};
  for (const key of ACCIDENT_REQUIRED) if (!form[key].trim()) errors[key] = t(`${NS}.err_required`, "This field is required.");
  if (form.dateOfOccurrence && form.dateOfOccurrence > today) errors.dateOfOccurrence = t(`${NS}.err_future`, "The date cannot be in the future.");
  if (form.inspectorateNotifiedOn && form.inspectorateNotifiedOn > today) errors.inspectorateNotifiedOn = t(`${NS}.err_future`, "The date cannot be in the future.");
  if (form.inspectorateNotifiedOn && form.dateOfOccurrence && form.inspectorateNotifiedOn < form.dateOfOccurrence) {
    errors.inspectorateNotifiedOn = t(`${NS}.err_notified_before`, "The inspectorate cannot be notified before the accident happened.");
  }
  const lost = Number(form.lostWorkdays);
  if (form.lostWorkdays && (!Number.isFinite(lost) || lost < ACCIDENT_LIMITS.lostMin || lost > ACCIDENT_LIMITS.lostMax)) errors.lostWorkdays = t(`${NS}.err_lost_days`, "Enter 0 to 365 days.");
  const age = Number(form.age);
  if (form.age && (!Number.isInteger(age) || age < ACCIDENT_LIMITS.ageMin || age > ACCIDENT_LIMITS.ageMax)) errors.age = t(`${NS}.err_age`, "Enter an age from 14 to 100.");
  return errors;
}

/** The POST /api/v1/compliance body: blank optional fields are left out, numbers are sent as numbers. */
export function accidentBody(form: AccidentForm): Record<string, unknown> {
  const body: Record<string, unknown> = { action: "accident", lostWorkdays: Number(form.lostWorkdays) };
  for (const [key, value] of Object.entries(form)) {
    if (key === "lostWorkdays" || !value.trim()) continue;
    body[key] = key === "age" ? Number(value) : value.trim();
  }
  return body;
}
