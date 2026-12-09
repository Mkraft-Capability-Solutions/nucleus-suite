import {
  CHANGE_REASON_SHORT_MESSAGE, coerceCustomValue, patchEmployeeMasterSchema, visaRuleIssues, VISA_ENTRY_TYPES,
  type CustomFieldValue, type EmployeeMasterView, type FieldIssue, type PatchEmployeeMaster,
} from "@/lib/employee-master/contract";

/**
 * Pure model for the Employee master panel: form draft, patch building and client validation.
 * Validation runs the shared contract (the same Zod schema, cross-field visa rules and custom-field
 * coercion the server applies), so client and server can never disagree on a rule.
 */

export type CustomDraftValue = string | boolean | null;
export type MasterDraft = {
  baseCurrency: string; payrollCurrency: string; fxRateOverride: string; payoutBankCurrency: string;
  isExpatriate: boolean; homeCountry: string; hostCountry: string; taxResidencyCountry: string; sponsorEntityId: string;
  visaType: string;
  /** Write-only: empty keeps the stored number. */
  visaNumber: string;
  visaIssuingCountry: string; visaIssueDate: string; visaExpiryDate: string; visaEntryType: "" | (typeof VISA_ENTRY_TYPES)[number];
  workPermitNumber: string; workPermitExpiryDate: string;
  /** Write-only: empty keeps the stored number. */
  passportNumber: string;
  passportIssuingCountry: string; passportIssueDate: string; passportExpiryDate: string; dependentVisaCount: string;
  custom: Record<string, CustomDraftValue>;
  /** Why the record is being changed; stored on the audit entry, not on the employee. */
  reason: string;
};

export type CurrencyKey = "baseCurrency" | "payrollCurrency" | "fxRateOverride" | "payoutBankCurrency";
export type VisaKey = Exclude<keyof MasterDraft, CurrencyKey | "custom" | "reason">;
export const CURRENCY_KEYS: readonly CurrencyKey[] = ["baseCurrency", "payrollCurrency", "fxRateOverride", "payoutBankCurrency"];
export const VISA_KEYS: readonly VisaKey[] = [
  "isExpatriate", "homeCountry", "hostCountry", "taxResidencyCountry", "sponsorEntityId", "visaType", "visaNumber",
  "visaIssuingCountry", "visaIssueDate", "visaExpiryDate", "visaEntryType", "workPermitNumber", "workPermitExpiryDate",
  "passportNumber", "passportIssuingCountry", "passportIssueDate", "passportExpiryDate", "dependentVisaCount",
];

/** Locale-key suffixes for every validation message (components.People.EmployeeMaster.issue_<code>). */
export const ISSUE_CODES = [
  "isoCurrency", "isoCountry", "fxPositive", "sponsor", "visaNumberShort", "visaNumberChars", "date", "expiryAfterIssue",
  "required", "text", "number", "option", "boolean", "unknownField", "tooLong", "invalid", "reasonShort",
] as const;
export type IssueCode = (typeof ISSUE_CODES)[number];
export type FieldErrors = Record<string, IssueCode>;

/** Contract messages (src/lib/employee-master/contract.ts and the service) → stable issue codes. */
const ISSUE_BY_MESSAGE: Record<string, IssueCode> = {
  "Use a 3-letter ISO 4217 currency code.": "isoCurrency",
  "Use a 2-letter ISO 3166 country code.": "isoCountry",
  "The exchange rate must be greater than zero.": "fxPositive",
  "Choose a sponsoring legal entity.": "sponsor",
  "Choose a legal entity of this organisation.": "sponsor",
  "Enter at least 4 characters.": "visaNumberShort",
  "Use letters, digits and hyphens.": "visaNumberChars",
  "Use the format YYYY-MM-DD.": "date",
  "The expiry date must be after the issue date.": "expiryAfterIssue",
  "Host country is required for an expatriate.": "required",
  "Visa type is required for an expatriate.": "required",
  "Visa number is required for an expatriate.": "required",
  "Issuing country is required for an expatriate.": "required",
  "Visa expiry date is required for an expatriate.": "required",
  "This field is required.": "required",
  "Enter a whole number.": "number",
  "Enter text.": "text",
  "Enter a number.": "number",
  "Choose one of the listed options.": "option",
  "Choose yes or no.": "boolean",
  "Unknown custom field.": "unknownField",
  [CHANGE_REASON_SHORT_MESSAGE]: "reasonShort",
};

export function issueCode(message: string): IssueCode {
  const known = ISSUE_BY_MESSAGE[message];
  if (known) return known;
  return /too big|<=|at most|max/i.test(message) ? "tooLong" : "invalid";
}

/** Server `details` (field path + contract message) → field errors keyed exactly like the client ones. */
export function mapServerIssues(details: readonly FieldIssue[]): FieldErrors {
  const errors: FieldErrors = {};
  for (const detail of details) {
    if (detail.field && !errors[detail.field]) errors[detail.field] = issueCode(detail.issue);
  }
  return errors;
}

const text = (value: string | null | undefined) => value ?? "";

export function draftFromView(view: EmployeeMasterView): MasterDraft {
  const { currency, visa } = view;
  return {
    baseCurrency: text(currency.baseCurrency), payrollCurrency: text(currency.payrollCurrency),
    fxRateOverride: currency.fxRateOverride === null ? "" : String(currency.fxRateOverride), payoutBankCurrency: text(currency.payoutBankCurrency),
    isExpatriate: visa.isExpatriate, homeCountry: text(visa.homeCountry), hostCountry: text(visa.hostCountry),
    taxResidencyCountry: text(visa.taxResidencyCountry), sponsorEntityId: text(visa.sponsorEntityId), visaType: text(visa.visaType),
    visaNumber: "", visaIssuingCountry: text(visa.visaIssuingCountry), visaIssueDate: text(visa.visaIssueDate),
    visaExpiryDate: text(visa.visaExpiryDate), visaEntryType: visa.visaEntryType ?? "",
    workPermitNumber: text(visa.workPermitNumber), workPermitExpiryDate: text(visa.workPermitExpiryDate),
    passportNumber: "", passportIssuingCountry: text(visa.passportIssuingCountry), passportIssueDate: text(visa.passportIssueDate),
    passportExpiryDate: text(visa.passportExpiryDate), dependentVisaCount: visa.dependentVisaCount === null || visa.dependentVisaCount === undefined ? "" : String(visa.dependentVisaCount),
    custom: Object.fromEntries(view.customFields.map((field) => [field.key, toCustomDraft(field.value)])),
    reason: "",
  };
}

function toCustomDraft(value: CustomFieldValue): CustomDraftValue {
  if (value === null) return null;
  if (typeof value === "boolean") return value;
  return String(value);
}

/** Draft custom value → the typed value the API stores (numbers as numbers, blanks as null). */
export function customPayloadValue(type: EmployeeMasterView["customFields"][number]["type"], value: CustomDraftValue): CustomFieldValue {
  if (value === null || typeof value === "boolean") return value;
  const trimmed = value.trim();
  if (trimmed === "") return null;
  return type === "NUMBER" ? Number(trimmed) : trimmed;
}

const nullable = (value: string) => (value.trim() === "" ? null : value.trim());
const iso = (value: string) => (value.trim() === "" ? null : value.trim().toUpperCase());

/** Only the fields that changed against the loaded view, plus the version and the change reason. */
export function buildPatch(view: EmployeeMasterView, draft: MasterDraft): PatchEmployeeMaster | null {
  const before = draftFromView(view);
  const currency: NonNullable<PatchEmployeeMaster["currency"]> = {};
  if (draft.baseCurrency !== before.baseCurrency) currency.baseCurrency = iso(draft.baseCurrency);
  if (draft.payrollCurrency !== before.payrollCurrency) currency.payrollCurrency = iso(draft.payrollCurrency);
  if (draft.payoutBankCurrency !== before.payoutBankCurrency) currency.payoutBankCurrency = iso(draft.payoutBankCurrency);
  if (draft.fxRateOverride.trim() !== before.fxRateOverride) currency.fxRateOverride = draft.fxRateOverride.trim() === "" ? null : Number(draft.fxRateOverride.trim());

  const visa: NonNullable<PatchEmployeeMaster["visa"]> = {};
  if (draft.isExpatriate !== before.isExpatriate) visa.isExpatriate = draft.isExpatriate;
  for (const key of ["homeCountry", "hostCountry", "taxResidencyCountry", "visaIssuingCountry", "passportIssuingCountry"] as const) {
    if (draft[key] !== before[key]) visa[key] = iso(draft[key]);
  }
  for (const key of ["sponsorEntityId", "visaType", "visaIssueDate", "visaExpiryDate", "workPermitNumber", "workPermitExpiryDate", "passportIssueDate", "passportExpiryDate"] as const) {
    if (draft[key] !== before[key]) visa[key] = nullable(draft[key]);
  }
  if (draft.visaEntryType !== before.visaEntryType) visa.visaEntryType = draft.visaEntryType === "" ? null : draft.visaEntryType;
  if (draft.visaNumber.trim() !== "") visa.visaNumber = draft.visaNumber.trim();
  if (draft.passportNumber.trim() !== "") visa.passportNumber = draft.passportNumber.trim();
  if (draft.dependentVisaCount.trim() !== before.dependentVisaCount) visa.dependentVisaCount = draft.dependentVisaCount.trim() === "" ? null : Number(draft.dependentVisaCount.trim());

  const customFields: Record<string, CustomFieldValue> = {};
  for (const field of view.customFields) {
    const next = draft.custom[field.key] ?? null;
    if (next !== (before.custom[field.key] ?? null)) customFields[field.key] = customPayloadValue(field.type, next);
  }

  const patch: PatchEmployeeMaster = { version: view.version, reason: draft.reason.trim() };
  if (Object.keys(currency).length) patch.currency = currency;
  if (Object.keys(visa).length) patch.visa = visa;
  if (Object.keys(customFields).length) patch.customFields = customFields;
  return patch.currency || patch.visa || patch.customFields ? patch : null;
}

/** Client validation: the shared schema, the merged-state visa rules and the custom-field definitions. */
export function validateDraft(view: EmployeeMasterView, draft: MasterDraft): FieldErrors {
  const issues: FieldIssue[] = [];
  const patch = buildPatch(view, draft);
  if (patch) {
    const parsed = patchEmployeeMasterSchema.safeParse(patch);
    if (!parsed.success) issues.push(...parsed.error.issues.map((issue) => ({ field: issue.path.join("."), issue: issue.message })));
  }
  issues.push(...visaRuleIssues({
    isExpatriate: draft.isExpatriate,
    hostCountry: iso(draft.hostCountry),
    visaType: nullable(draft.visaType),
    hasVisaNumber: draft.visaNumber.trim() !== "" || view.visa.visaNumber !== null || view.visa.visaNumberLast4 !== null,
    visaIssuingCountry: iso(draft.visaIssuingCountry),
    visaIssueDate: nullable(draft.visaIssueDate),
    visaExpiryDate: nullable(draft.visaExpiryDate),
    passportIssueDate: nullable(draft.passportIssueDate),
    passportExpiryDate: nullable(draft.passportExpiryDate),
  }));
  // Like the server, only the custom values being written are checked against their definitions.
  for (const field of view.customFields.filter((item) => patch?.customFields && item.key in patch.customFields)) {
    const result = coerceCustomValue(field, customPayloadValue(field.type, draft.custom[field.key] ?? null));
    if ("issue" in result) issues.push({ field: `customFields.${field.key}`, issue: result.issue });
  }
  return mapServerIssues(issues);
}

/** Path of a draft field in the API contract (and in FieldErrors). */
export function fieldPath(key: CurrencyKey | VisaKey): string {
  return (CURRENCY_KEYS as readonly string[]).includes(key) ? `currency.${key}` : `visa.${key}`;
}

export type CountdownTone = "expired" | "danger" | "warning" | "ok";
/** Day thresholds for the visa / permit expiry pill. */
export const EXPIRY_DANGER_DAYS = 15;
export const EXPIRY_WARNING_DAYS = 30;
const DAY_MS = 86_400_000;

/** Whole days from `today` to `expiry` (both YYYY-MM-DD, calendar dates, no time zone drift). */
export function daysUntil(expiry: string, today: string): number | null {
  const parse = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? Date.UTC(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10))) : Number.NaN);
  const end = parse(expiry);
  const start = parse(today);
  if (Number.isNaN(end) || Number.isNaN(start)) return null;
  return Math.round((end - start) / DAY_MS);
}

export function countdownTone(days: number): CountdownTone {
  if (days < 0) return "expired";
  if (days <= EXPIRY_DANGER_DAYS) return "danger";
  if (days <= EXPIRY_WARNING_DAYS) return "warning";
  return "ok";
}

/** Today's calendar date in the viewer's time zone as YYYY-MM-DD. */
export function localToday(now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** UX gate only (the server enforces employee.write): super admins or holders of employee.write may edit. */
export function canWriteMaster(context: { permissions?: readonly string[]; roles?: readonly string[] } | null | undefined): boolean {
  if (!context) return false;
  const superAdmin = (context.roles ?? []).some((role) => role.toUpperCase() === "SUPER_ADMIN");
  return superAdmin || (context.permissions ?? []).includes("employee.write");
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isRecordId = (value: unknown): value is string => typeof value === "string" && UUID.test(value);
