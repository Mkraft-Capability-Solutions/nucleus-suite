import type { Translate } from "./api";

/**
 * Client-side checks for the onboarding dialogs (asset register / allocate, asset return, award nomination).
 * They mirror the server schemas (`registerCatalogAssetSchema`, `allocateAssetSchema`, `returnAssetSchema`,
 * `nominateRecognitionSchema`) so mistakes show next to the field; the server stays authoritative.
 */

const NS = "components.Workspace.OnboardingView";
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** Field limits of the asset catalogue schema. */
export const ASSET_LIMITS = { brand: 50, model: 80, assetCode: 30, serialNumber: 50, reason: 500, reasonMin: 3 } as const;
/** Return remarks: a damaged or lost asset needs a fuller explanation. */
export const RETURN_LIMITS = { reasonMin: 3, remarksMin: 10, max: 500 } as const;
export const CITATION_MAX = 4000;
/** Return conditions that raise a recovery line on full and final settlement. */
export const RECOVERABLE_CONDITIONS: ReadonlySet<string> = new Set(["damaged", "lost"]);

export type AssetForm = {
  assetType: string; brand: string; model: string; assetCode: string; serialNumber: string; condition: string;
  value: string; currency: string; issuedOn: string; reason: string;
};
export type AssetField = keyof AssetForm | "holder";
export type AssetErrors = Partial<Record<AssetField, string>>;

/** Display order of the asset fields; the first invalid one gets focus. */
export const ASSET_FIELD_ORDER: readonly AssetField[] = ["assetType", "brand", "model", "assetCode", "serialNumber", "condition", "value", "currency", "holder", "issuedOn", "reason"];

export function isIsoDate(value: string): boolean {
  return ISO_DATE.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}

function isAmount(value: string): boolean {
  return value.trim() !== "" && !Number.isNaN(Number(value)) && Number(value) >= 0;
}

export function validateAsset(form: AssetForm, hasHolder: boolean, t: Translate): AssetErrors {
  const required = t(`${NS}.err_required`, "This field is required.");
  const tooLong = (max: number) => t(`${NS}.err_max`, "Keep this under {max} characters.", { max });
  const next: AssetErrors = {};
  if (!form.brand.trim()) next.brand = required; else if (form.brand.trim().length > ASSET_LIMITS.brand) next.brand = tooLong(ASSET_LIMITS.brand);
  if (!form.model.trim()) next.model = required; else if (form.model.trim().length > ASSET_LIMITS.model) next.model = tooLong(ASSET_LIMITS.model);
  if (!form.assetCode.trim()) next.assetCode = required;
  else if (form.assetCode.trim().length > ASSET_LIMITS.assetCode || !CODE_PATTERN.test(form.assetCode.trim())) next.assetCode = t(`${NS}.err_asset_code`, "Use up to 30 letters, digits, dot, slash, underscore or hyphen.");
  if (!form.serialNumber.trim()) next.serialNumber = required; else if (form.serialNumber.trim().length > ASSET_LIMITS.serialNumber) next.serialNumber = tooLong(ASSET_LIMITS.serialNumber);
  if (form.value.trim() !== "" && !isAmount(form.value)) next.value = t(`${NS}.err_amount`, "Enter an amount of zero or more.");
  if (form.value.trim() !== "" && !form.currency) next.currency = t(`${NS}.err_currency`, "A replacement value needs its currency.");
  if (hasHolder) {
    if (!isIsoDate(form.issuedOn)) next.issuedOn = t(`${NS}.err_date`, "Enter a valid date.");
    if (form.reason.trim().length < ASSET_LIMITS.reasonMin) next.reason = t(`${NS}.err_reason_min`, "Enter at least {min} characters.", { min: ASSET_LIMITS.reasonMin });
  }
  return next;
}

export type ReturnDraft = { condition: string; returnedOn: string; recovery: string; reason: string; issuedOn: string | null };
export type ReturnErrors = Partial<Record<"returnedOn" | "recovery" | "reason", string>>;

export function returnReasonMinimum(condition: string): number {
  return RECOVERABLE_CONDITIONS.has(condition) ? RETURN_LIMITS.remarksMin : RETURN_LIMITS.reasonMin;
}

export function validateReturn(draft: ReturnDraft, t: Translate): ReturnErrors {
  const next: ReturnErrors = {};
  if (!isIsoDate(draft.returnedOn)) next.returnedOn = t(`${NS}.err_date`, "Enter a valid date.");
  else if (draft.issuedOn && draft.returnedOn < draft.issuedOn) next.returnedOn = t(`${NS}.err_return_before_issue`, "The return date cannot precede the issue date.");
  if (RECOVERABLE_CONDITIONS.has(draft.condition) && !isAmount(draft.recovery)) next.recovery = t(`${NS}.err_recovery`, "Enter the recovery amount; 0 if nothing is recovered.");
  const min = returnReasonMinimum(draft.condition);
  if (draft.reason.trim().length < min) next.reason = t(`${NS}.err_reason_min`, "Enter at least {min} characters.", { min });
  return next;
}

export type NominationDraft = { hasNominee: boolean; programmeId: string; citation: string; amount: string; period: [string, string]; ceilingMinor: number | null };
export type NominationErrors = Partial<Record<"nominee" | "programmeId" | "citation" | "amount" | "period", string>>;

/** Amount entered in major units → minor units (2 decimals), or null when empty or not a number. */
export function toMinor(amount: string): number | null {
  if (amount.trim() === "") return null;
  const value = Number(amount);
  return Number.isFinite(value) ? Math.round(value * 100) : null;
}

export function validateNomination(draft: NominationDraft, citationMinimum: number, t: Translate, formatCeiling: (minor: number) => string): NominationErrors {
  const next: NominationErrors = {};
  const required = t(`${NS}.err_required`, "This field is required.");
  if (!draft.hasNominee) next.nominee = required;
  if (!draft.programmeId) next.programmeId = required;
  const length = draft.citation.trim().length;
  if (length < citationMinimum) next.citation = t(`${NS}.err_citation_min`, "The citation must be at least {min} characters; it prints on the certificate.", { min: citationMinimum });
  if (length > CITATION_MAX) next.citation = t(`${NS}.err_max`, "Keep this under {max} characters.", { max: CITATION_MAX });
  if (draft.amount.trim() !== "") {
    const minor = toMinor(draft.amount);
    if (minor === null || minor < 0) next.amount = t(`${NS}.err_amount`, "Enter an amount of zero or more.");
    else if (draft.ceilingMinor !== null && minor > draft.ceilingMinor) next.amount = t(`${NS}.err_ceiling`, "The programme allows at most {max}.", { max: formatCeiling(draft.ceilingMinor) });
  }
  if (!draft.period[0] || !draft.period[1]) next.period = t(`${NS}.err_period`, "Enter the period the award covers.");
  else if (draft.period[1] < draft.period[0]) next.period = t(`${NS}.err_period_order`, "The period ends before it starts.");
  return next;
}

/** First and last day (YYYY-MM-DD) of the month containing `today`. */
export function monthBounds(today: string): [string, string] {
  const [year, month] = today.split("-").map(Number);
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  return [`${year}-${mm}-01`, `${year}-${mm}-${String(last).padStart(2, "0")}`];
}

/** Whole calendar days from `from` to `to` (both YYYY-MM-DD), or null when either is not a date. */
export function daysBetween(from: string | null, to: string | null): number | null {
  if (!from || !to || !isIsoDate(from) || !isIsoDate(to)) return null;
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** A YYYY-MM-DD date in the viewer's locale (medium style, read as a calendar date), or null when it is not a date. */
export function formatIsoDate(iso: string | null, locale: string | undefined): string | null {
  if (!iso || !isIsoDate(iso)) return null;
  return new Intl.DateTimeFormat(locale || undefined, { dateStyle: "medium", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
}

/** An amount in minor units with its ISO currency, in the viewer's locale; null when there is nothing to show. */
export function formatMinorAmount(minor: number | null, currency: string | null, locale: string | undefined): string | null {
  if (minor === null || !Number.isFinite(minor)) return null;
  if (!currency) return new Intl.NumberFormat(locale || undefined, { maximumFractionDigits: 2 }).format(minor / 100);
  try {
    return new Intl.NumberFormat(locale || undefined, { style: "currency", currency: currency.toUpperCase() }).format(minor / 100);
  } catch {
    return `${currency.toUpperCase()} ${new Intl.NumberFormat(locale || undefined).format(minor / 100)}`;
  }
}
